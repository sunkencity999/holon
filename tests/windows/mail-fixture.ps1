# Disposable doubles only. Run from the repository root, one JSON request on stdin.
$ErrorActionPreference = 'Stop'
function Get-MgContext {
    @{AuthType='Delegated';TenantId='tenant';Account='fixture@example.org';Scopes=@('Mail.Read')}
}
function Invoke-MgGraphRequest($Method,$Uri,$Headers) {
    if($Method -ne 'GET' -or !$Uri.StartsWith('https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages')){ throw 'Wrong scope' }
    $row=@{id='m1';from=@{emailAddress=@{address='sender@example.org'}};subject='Report'}
    if ($Uri.Contains('messages?')) { return @{ value=@($row) } }
    if ($Headers.Prefer -ne 'outlook.body-content-type="text"') { throw 'No plain text request' }
    $row.body=@{contentType='text';content='Synthetic only'}
    return $row
}
function New-Object($ComObject) {
    if ($ComObject -ne 'Outlook.Application') {throw 'Unexpected client'}
    $store=[pscustomobject]@{StoreID='test'}
    $store | Add-Member ScriptMethod GetDefaultFolder {param($id)
        if($id -ne 6){throw 'Wrong folder'}
        $items=[pscustomobject]@{Count=1}
        $items | Add-Member ScriptMethod Sort {}
        $items | Add-Member ScriptMethod Item {return @{Class=43;SenderEmailAddress='sender@example.org';Subject='Report';EntryID='m1'}}
        return @{EntryID='inbox';Items=$items}
    }
    $account=[pscustomobject]@{DeliveryStore=$store;SmtpAddress='fixture@example.org'}
    $session=[pscustomobject]@{Accounts=@($account)}
    $session | Add-Member ScriptMethod GetItemFromID {param($entry,$account)
        if($account -cne 'test' -or $entry -ne 'm1'){throw 'Wrong message'}
        return @{Parent=@{EntryID='inbox'};Class=43;SenderEmailAddress='sender@example.org';Body='Synthetic only';Subject='Report'}
    }
    $app=[pscustomobject]@{Session=$session}
    $app | Add-Member ScriptMethod CreateItem {
        $draft=[pscustomobject]@{SendUsingAccount=$null;Subject='';Body='';To='';CC='';BCC=''}
        $draft | Add-Member ScriptMethod Display {
            if ($this.SendUsingAccount.SmtpAddress -ne 'fixture@example.org' -or $this.BCC -ne 'blind@example.net'){throw 'Review changed'}
        }
        return $draft
    }
    return $app
}
& "$PSScriptRoot/../../image/classes/deck-container/holon-mail.ps1"
