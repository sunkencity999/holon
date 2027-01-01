# Run in the signed-in Windows session. Input is JSON, never a command.
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$q = [Console]::In.ReadToEnd() | ConvertFrom-Json
function Emit($value) { [Console]::WriteLine(($value | ConvertTo-Json -Compress -Depth 7)); exit 0 }
function ShortText([string]$value,[int]$size) { $value.Substring(0,[Math]::Min($size,$value.Length)) }
if ($q.op -eq 'discover') {
    Emit @{ classic=[bool][type]::GetTypeFromProgID('Outlook.Application')
        graph=[bool](Get-Module -ListAvailable Microsoft.Graph.Authentication | Select-Object -First 1) }
}
if ($q.client -eq 'graph') {
    # Use an existing, explicitly delegated Microsoft Graph PowerShell session only.
    $ctx=Get-MgContext
    if ($ctx.AuthType -ne 'Delegated' -or !$ctx.Account -or $ctx.Scopes -notcontains 'Mail.Read') { throw 'No delegated access' }
    $account=$ctx.TenantId + '|' + $ctx.Account
    if ($q.op -eq 'accounts') { Emit @{accounts=@(@{id=$account;address=$ctx.Account})} }
    if ($q.account -cne $account) { throw 'Account changed' }
    $url='https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages'
    if ($q.op -eq 'search') {
        $items=(Invoke-MgGraphRequest -Method GET -Uri ($url+'?$top=75&$select=id,from,subject')).value
        $rows=@(foreach($m in $items) {
            $from=$m.from.emailAddress.address
            if (($from+' '+$m.subject).IndexOf($q.query,[StringComparison]::OrdinalIgnoreCase) -ge 0) {
                @{id=$m.id;from=$from;subject=(ShortText $m.subject 240)}
            }
        })
        Emit @{rows=@($rows | Select-Object -First 12)}
    }
    if ($q.op -eq 'read') {
        $m=Invoke-MgGraphRequest -Method GET -Uri ($url+'/'+[Uri]::EscapeDataString($q.id)+'?$select=from,body,subject') -Headers @{Prefer='outlook.body-content-type="text"'}
        if ($m.body.contentType -ne 'text') { throw 'Plain text unavailable' }
        Emit @{body=(ShortText $m.body.content 4000);subject=(ShortText $m.subject 240);from=$m.from.emailAddress.address}
    }
    throw 'Unsupported Graph request'
}
$outlook=New-Object -ComObject Outlook.Application
$list=@(foreach($a in $outlook.Session.Accounts) {
    if ($a.SmtpAddress -and $a.DeliveryStore) {
        @{id=($a.DeliveryStore.StoreID + '|' + $a.SmtpAddress);address=$a.SmtpAddress}
    }
})
if ($q.op -eq 'accounts') { Emit @{accounts=$list} }
$accounts=@($outlook.Session.Accounts | Where-Object { ($_.DeliveryStore.StoreID + '|' + $_.SmtpAddress) -ceq $q.account })
if ($accounts.Count -ne 1) {throw 'Select one account'}
$acct=$accounts[0]
if ($q.op -eq 'compose') {
    $item=$outlook.CreateItem(0)
    $item.SendUsingAccount=$acct
    $item.Subject=$q.subject
    $item.Body=$q.body
    $item.To=$q.to -join ';'
    $item.CC=$q.cc -join ';'
    $item.BCC=$q.bcc -join ';'
    $item.Display($false)
    Emit @{status='handoff'}
}
if (@($list | Where-Object { $_.id.Split('|')[0] -eq $acct.DeliveryStore.StoreID }).Count -ne 1) { throw 'Shared inbox' }
$inbox=$acct.DeliveryStore.GetDefaultFolder(6)
if ($q.op -eq 'search') {
    $items=$inbox.Items
    $items.Sort('[ReceivedTime]',$true)
    $rows=@()
    for($i=1;$i -le [Math]::Min(75,$items.Count) -and $rows.Count -lt 12;$i++){
        $m=$items.Item($i)
        if ($m.Class -eq 43 -and ($m.SenderEmailAddress+' '+$m.Subject).IndexOf($q.query,[StringComparison]::OrdinalIgnoreCase) -ge 0) {
            $rows+=@{id=$m.EntryID;from=$m.SenderEmailAddress;subject=(ShortText $m.Subject 240)}
        }
    }
    Emit @{rows=$rows}
}
if ($q.op -eq 'read') {
    $m=$outlook.Session.GetItemFromID($q.id,$acct.DeliveryStore.StoreID)
    if ($m.Parent.EntryID -cne $inbox.EntryID -or $m.Class -ne 43) {throw 'Message moved'}
    Emit @{body=(ShortText $m.Body 4000);subject=(ShortText $m.Subject 240);from=$m.SenderEmailAddress}
}
throw 'Unsupported request'
