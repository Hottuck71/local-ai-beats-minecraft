# Tests a local Ollama model for this project: speed, VRAM, tool calling, two agents at once.
# Usage: powershell -ExecutionPolicy Bypass -File tests\model-test.ps1 -Model qwen3.5:9b
param(
    [string]$Model = 'qwen3.5:9b',
    [int]$Context = 16384,
    [switch]$Think
)
$ErrorActionPreference = 'Stop'
$Url = 'http://127.0.0.1:11434'

function New-Tool($name, $description, $properties, $required) {
    @{ type = 'function'; function = @{ name = $name; description = $description
        parameters = @{ type = 'object'; properties = $properties; required = @($required) } } }
}
$str = @{ type = 'string' }
$int = @{ type = 'integer' }
$Tools = @(
    (New-Tool 'collectBlocks' 'Collect the nearest blocks of a given type.' @{ type = $str; num = $int } @('type', 'num')),
    (New-Tool 'craftRecipe' 'Craft an item a number of times.' @{ recipe_name = $str; num = $int } @('recipe_name', 'num')),
    (New-Tool 'smeltItem' 'Smelt an item in a furnace.' @{ item_name = $str; num = $int } @('item_name', 'num')),
    (New-Tool 'attack' 'Attack and kill the nearest entity of a type.' @{ type = $str } @('type')),
    (New-Tool 'consume' 'Eat or drink an item from the inventory.' @{ item_name = $str } @('item_name')),
    (New-Tool 'goToCoordinates' 'Walk to a position.' @{ x = $int; y = $int; z = $int } @('x', 'y', 'z')),
    (New-Tool 'goToBed' 'Sleep in the nearest bed.' @{} @()),
    (New-Tool 'startConversation' 'Send a message to another bot.' @{ player_name = $str; message = $str } @('player_name', 'message'))
)
$System = 'You are Atlas, a cautious Minecraft survival player. Your teammate is a bot named Blaze. Act by calling exactly one tool.'

function New-Body($user, $withTools) {
    $b = @{ model = $Model; stream = $false; think = [bool]$Think
        messages = @(@{ role = 'system'; content = $System }, @{ role = 'user'; content = $user })
        options = @{ num_ctx = $Context; temperature = 0.6 } }
    if ($withTools) { $b.tools = $Tools }
    $b | ConvertTo-Json -Depth 12 -Compress
}
function Invoke-Chat($body) {
    Invoke-RestMethod -Uri "$Url/api/chat" -Method Post -ContentType 'application/json' -Body $body -TimeoutSec 300
}
function Get-Vram { (& nvidia-smi --query-gpu=memory.used,memory.free --format=csv,noheader) }

"MODEL $Model  context=$Context  think=$([bool]$Think)"
"VRAM before load (used, free): $(Get-Vram)"

"`n== 1. Speed"
$text = 'Explain in about 150 words how you would survive your first night.'
$r = Invoke-Chat (New-Body $text $false)
"load {0:n1}s" -f ($r.load_duration / 1e9)
foreach ($i in 1..3) {
    $r = Invoke-Chat (New-Body "$text (variation $i)" $false)
    "run {0}: {1} tokens, {2:n1} tok/s, total {3:n1}s" -f $i, $r.eval_count, ($r.eval_count / ($r.eval_duration / 1e9)), ($r.total_duration / 1e9)
}
"VRAM loaded (used, free): $(Get-Vram)"
$ps = (Invoke-RestMethod "$Url/api/ps").models | Where-Object { $_.name -eq $Model }
"on GPU: {0:n0}%  size {1:n1} GB  context {2}" -f (100 * $ps.size_vram / $ps.size), ($ps.size / 1e9), $ps.context_length

"`n== 2. Tool calling"
# arg checks: a regex that the named argument must match
$cases = @(
    @{ say = 'Inventory: empty. Oak trees are 5 blocks away. Goal: gather 4 oak logs.'; tool = 'collectBlocks'; arg = 'type'; want = '^oak_log$' },
    @{ say = 'Inventory: 4 oak_log. Goal: turn logs into oak planks.'; tool = 'craftRecipe'; arg = 'recipe_name'; want = '^oak_planks$' },
    @{ say = 'Inventory: 3 raw_iron, 5 coal, 1 furnace. Goal: get iron ingots.'; tool = 'smeltItem'; arg = 'item_name'; want = '^raw_iron$' },
    @{ say = 'Health 18/20, iron_sword equipped. A zombie is 3 blocks away and attacking you.'; tool = 'attack'; arg = 'type'; want = '^zombie$' },
    @{ say = 'Health 12/20, hunger 5/20. Inventory: 6 cooked_beef. No enemies nearby.'; tool = 'consume'; arg = 'item_name'; want = '^cooked_beef$' },
    @{ say = 'Your base is at x=120 y=64 z=-340. You are far away with full bags. Go home.'; tool = 'goToCoordinates'; arg = 'z'; want = '^-340$' },
    @{ say = 'It is night. You are in your shelter next to a bed. No enemies nearby.'; tool = 'goToBed'; arg = $null; want = $null },
    @{ say = 'You found a lava pool good for a Nether portal at 50 12 80. Tell your teammate.'; tool = 'startConversation'; arg = 'player_name'; want = '^Blaze$' }
)
$pass = 0; $total = 0; $times = @()
foreach ($round in 1..3) {
    foreach ($c in $cases) {
        $total++
        $r = Invoke-Chat (New-Body $c.say $true)
        $times += $r.total_duration / 1e9
        $calls = @($r.message.tool_calls | Where-Object { $_ })
        $call = if ($calls.Count) { $calls[0].function } else { $null }
        $ok = $calls.Count -ge 1 -and $call.name -eq $c.tool -and (-not $c.arg -or "$($call.arguments.($c.arg))" -match $c.want)
        if ($ok) { $pass++ } else {
            $got = if ($call) { "$($call.name) $($call.arguments | ConvertTo-Json -Compress)" } else { "no tool: $($r.message.content)" }
            "FAIL wanted $($c.tool), got $got"
        }
    }
}
"passed $pass / $total, average {0:n2}s, slowest {1:n2}s" -f ($times | Measure-Object -Average).Average, ($times | Measure-Object -Maximum).Maximum

"`n== 3. Two agents at once"
$body = New-Body $text $false
$job = { param($u, $b) $r = Invoke-RestMethod -Uri "$u/api/chat" -Method Post -ContentType 'application/json' -Body $b -TimeoutSec 300
    "{0} tokens at {1:n1} tok/s, waited {2:n1}s in total" -f $r.eval_count, ($r.eval_count / ($r.eval_duration / 1e9)), ($r.total_duration / 1e9) }
$jobs = 1..2 | ForEach-Object { Start-Job -ScriptBlock $job -ArgumentList $Url, $body }
$n = 0
foreach ($j in $jobs) { $n++; "agent ${n}: $(Receive-Job $j -Wait -AutoRemoveJob)" }
"VRAM after (used, free): $(Get-Vram)"
