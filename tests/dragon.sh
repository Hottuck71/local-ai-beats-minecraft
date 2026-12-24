#!/bin/bash
# Tests the dragon fight alone: iron gear, bow and arrows, on the platform where the portal lets out. tests/dragon.sh seconds seed slot [arrows]
# AXE=1 hands out an iron axe as well.
# NOCRYSTALS=1 takes the crystals away first: only the dragon itself is practised.
E="execute in minecraft:the_end run"
[ -n "$NOCRYSTALS" ] && NC="$E forceload add -48 -48 47 47;sleep 12;$E kill @e[type=minecraft:end_crystal];sleep 2;$E kill @e[type=minecraft:end_crystal];"
GIVE=${EXTRA:+$EXTRA,}iron_chestplate:1,iron_leggings:1,iron_helmet:1,iron_boots:1,shield:2,iron_sword:1,${AXE:+iron_axe:1,}diamond_pickaxe:1,cobblestone:256,cooked_beef:48,bow:1,arrow:${4:-64} \
CMDS="$NC$E forceload add 98 -2 102 2;$E fill 98 48 -2 102 48 2 minecraft:obsidian;$E fill 98 49 -2 102 51 2 minecraft:air;$E tp @BOT 100 49 0" \
"/c/Program Files/nodejs/node.exe" "$(dirname "$0")/route.test.mjs" dragon:1 $1 $2 $3
