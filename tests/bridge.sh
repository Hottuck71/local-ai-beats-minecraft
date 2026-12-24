#!/bin/bash
# Walks over a zigzag bridge one block wide, high over the lava sea. tests/bridge.sh slot ways [NOEDGE=1 before it: without the sneaking]
E="execute in minecraft:the_nether run"; X=-420; Z=60; Y=70; C="$E forceload add $X $Z $((X+48)) $((Z+48));sleep 6;$E fill $((X-3)) $((Y-6)) $((Z-3)) $((X+44)) $((Y+8)) $((Z+25)) air;$E fill $((X-3)) $((Y-15)) $((Z-3)) $((X+44)) $((Y-7)) $((Z+25)) air;$E fill $((X-3)) $((Y-25)) $((Z-3)) $((X+44)) $((Y-16)) $((Z+25)) air;$E fill $((X-3)) $((Y-26)) $((Z-3)) $((X+44)) $((Y-26)) $((Z+25)) lava"
x=$X; z=$Z; y=$Y; for k in 1 2 3 4 5; do C="$C;$E fill $x $((y-1)) $z $((x+7)) $((y-1)) $z cobblestone;$E fill $((x+7)) $((y-1)) $z $((x+7)) $((y-1)) $((z+4)) cobblestone"; x=$((x+7)); z=$((z+4)); done; C="$C;$E tp @BOT $X $Y $Z"
GIVE=iron_chestplate:1,iron_leggings:1,iron_helmet:1,golden_boots:1,diamond_pickaxe:1 CMDS="$C" WAY="$x $y $z;$X $Y $Z" "/c/Program Files/nodejs/node.exe" "$(dirname "$0")/route.test.mjs" walk:$2 100 1005 $1
