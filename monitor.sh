#!/bin/bash
while true; do
  S=$(curl -s https://api.battle.training/api/bots/steel-nomad | python3 -c "
import json,sys
d=json.load(sys.stdin)
v=d['versions'][0]
l=d.get('ladders') or []
rank = l[0].get('rank') if l else None
print(f\"$(date +%H:%M) sets={v['games']} W={v['wins']} L={v['losses']} rating={v['rating']} rd={v['rd']} rank={rank}\")" 2>/dev/null)
  echo "$S" >> ~/battle-bot/monitor.log
  sleep 600
done
