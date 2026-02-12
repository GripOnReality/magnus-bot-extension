#!/bin/bash
# Recursive Lichess Masters Opening Explorer Scraper
# Explores top N moves at each level, up to configurable depth

API_BASE="https://explorer.lichess.ovh/masters"
CACHE_DIR="/tmp/lichess_cache"
OUTPUT_FILE="C:/Users/imaru/OneDrive/Documentos/vscode projects/magnus-bot-extension/research/scraped_positions.jsonl"
DELAY=1.2  # Be nice to Lichess API (rate limit ~1 req/s)

mkdir -p "$CACHE_DIR"
> "$OUTPUT_FILE"

TOTAL_FETCHED=0
TOTAL_POSITIONS=0

fetch_position() {
    local fen_encoded="$1"
    local fen_readable="$2"
    local depth="$3"
    local max_depth="$4"
    local top_n="$5"
    local move_path="$6"
    
    if [ "$depth" -ge "$max_depth" ]; then
        return
    fi
    
    # Cache key from FEN
    local cache_key=$(echo "$fen_readable" | md5sum | cut -d' ' -f1)
    local cache_file="$CACHE_DIR/$cache_key.json"
    
    local json=""
    if [ -f "$cache_file" ]; then
        json=$(cat "$cache_file")
    else
        sleep "$DELAY"
        json=$(curl -sL "${API_BASE}?fen=${fen_encoded}&topGames=0&recentGames=0" 2>/dev/null)
        if [ $? -ne 0 ] || [ -z "$json" ]; then
            echo "  [ERROR] Failed to fetch: $fen_readable" >&2
            return
        fi
        echo "$json" > "$cache_file"
        TOTAL_FETCHED=$((TOTAL_FETCHED + 1))
    fi
    
    # Parse moves using python
    local moves_data=$(python3 -c "
import json, sys, urllib.parse
try:
    data = json.loads('''$json''')
except:
    data = json.load(open('$cache_file'))
moves = data.get('moves', [])
total_games = data.get('white',0) + data.get('draws',0) + data.get('black',0)
# Sort by total games
for m in moves:
    m['total'] = m['white'] + m['draws'] + m['black']
moves.sort(key=lambda x: x['total'], reverse=True)
# Output top N moves
for m in moves[:$top_n]:
    print(f\"{m['uci']}|{m['san']}|{m['total']}|{m['white']}|{m['draws']}|{m['black']}\")
" 2>/dev/null)
    
    if [ -z "$moves_data" ]; then
        return
    fi
    
    # For each top move, record the position->move mapping and recurse
    local first_move=""
    local move_count=0
    while IFS='|' read -r uci san total white draws black; do
        if [ -z "$uci" ]; then continue; fi
        
        if [ $move_count -eq 0 ]; then
            # Record: this FEN -> best move (most popular)
            first_move="$uci"
            echo "{\"fen\":\"$fen_readable\",\"move\":\"$uci\",\"san\":\"$san\",\"games\":$total,\"white\":$white,\"draws\":$draws,\"black\":$black,\"depth\":$depth,\"path\":\"$move_path\"}" >> "$OUTPUT_FILE"
            TOTAL_POSITIONS=$((TOTAL_POSITIONS + 1))
            if [ $((TOTAL_POSITIONS % 25)) -eq 0 ]; then
                echo "  [Progress] $TOTAL_POSITIONS positions collected, $TOTAL_FETCHED API calls" >&2
            fi
        fi
        
        move_count=$((move_count + 1))
    done <<< "$moves_data"
}

echo "=== Lichess Masters Opening Explorer Scraper ===" >&2
echo "Starting recursive exploration..." >&2
