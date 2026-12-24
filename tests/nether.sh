#!/bin/bash
# Tests one Nether skill alone: puts the bot in iron gear at a place in the Nether. tests/nether.sh item:num seconds seed slot x y z
GIVE=${EXTRA:+$EXTRA,}iron_chestplate:1,iron_leggings:1,iron_helmet:1,golden_boots:1,shield:3,iron_sword:1,diamond_pickaxe:1,cobblestone:192,cooked_beef:24 \
CMDS="execute in minecraft:the_nether run forceload add $5 $7;execute in minecraft:the_nether run fill $(($5-2)) $(($6-1)) $(($7-2)) $(($5+2)) $(($6-1)) $(($7+2)) minecraft:netherrack;execute in minecraft:the_nether run fill $(($5-1)) $6 $(($7-1)) $(($5+1)) $(($6+2)) $(($7+1)) minecraft:air;execute in minecraft:the_nether run tp @BOT $5 $6 $7" \
"/c/Program Files/nodejs/node.exe" "$(dirname "$0")/route.test.mjs" $1 $2 $3 $4
