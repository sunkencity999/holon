# Disposable UIA targets. Only the UUID-named fixture is eligible for selection.
param([string]$Name)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
$form = New-Object Windows.Forms.Form
$form.Text = $Name
$field = New-Object Windows.Forms.TextBox
$field.AccessibleName = 'Display name'
$secret = New-Object Windows.Forms.TextBox
$secret.AccessibleName = 'Private'
$secret.Top = 35
$secret.UseSystemPasswordChar = $true
$check = New-Object Windows.Forms.CheckBox
$check.Text = 'Enabled'
$check.Top = 70
$button = New-Object Windows.Forms.Button
$button.Text = 'Test'
$button.Top = 105
$button.Add_Click({ [Console]::WriteLine('pressed') })
$form.Controls.AddRange(@($field,$secret,$check,$button))
$form.Add_Shown({ [Console]::WriteLine('ready') })
[Windows.Forms.Application]::Run($form)
