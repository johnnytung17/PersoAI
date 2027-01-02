# Dot-source this in the window that publishes the app: Windows does not go to sleep by itself while that window is open
# (the screen may still turn off). No system setting is changed. Closing the lid or the power button still puts it to sleep.
Add-Type -Namespace PersoAI -Name Power -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint flags);'
# ES_CONTINUOUS | ES_SYSTEM_REQUIRED
if ([PersoAI.Power]::SetThreadExecutionState([uint32]2147483649) -eq 0) { Write-Host 'Could not keep the computer awake: turn off sleep in the Windows power settings.' -ForegroundColor Yellow }
else { Write-Host 'The computer stays awake while this window is open.' }
