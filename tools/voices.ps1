# Used by voices.mjs. Each input line is one message (base64 JSON). It is only ever read as text, never run.
Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
$installed = @($s.GetInstalledVoices() | Where-Object { $_.Enabled } | ForEach-Object { $_.VoiceInfo.Name })
[Console]::Out.WriteLine("voices: $($installed -join ', ')")
while ($null -ne ($line = [Console]::In.ReadLine())) {
    try {
        $m = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($line)) | ConvertFrom-Json
        if ($installed -contains $m.voice) { $s.SelectVoice($m.voice) }
        $s.Rate = [int]$m.speed
        if ($m.wav) { $s.SetOutputToWaveFile($m.wav) } else { $s.SetOutputToDefaultAudioDevice() }
        $text = [Security.SecurityElement]::Escape($m.text)
        $s.SpeakSsml("<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='en-US'><prosody pitch='$($m.pitch)'>$text</prosody></speak>")
        if ($m.wav) { $s.SetOutputToNull() }
        [Console]::Out.WriteLine('done')
    } catch { [Console]::Out.WriteLine("failed: $($_.Exception.Message)") }
}
$s.Dispose()
