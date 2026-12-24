#!/bin/bash
# Tests the way to the End alone: iron gear and 14 ender eyes, on the surface at x z. tests/end.sh seconds seed slot x z
GIVE=iron_chestplate:1,iron_leggings:1,iron_helmet:1,iron_boots:1,shield:2,iron_sword:1,diamond_pickaxe:1,cobblestone:192,cooked_beef:24,ender_eye:14 \
CMDS="forceload add $4 $5;spreadplayers $4 $5 0 24 false @BOT" \
"/c/Program Files/nodejs/node.exe" "$(dirname "$0")/route.test.mjs" end:1 $1 $2 $3
