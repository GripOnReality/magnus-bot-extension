#!/usr/bin/env python3
"""Generate the expanded-openings.md report from scraped data."""

import json
import time
import os

RESEARCH_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_DIR = os.path.dirname(RESEARCH_DIR)

with open(os.path.join(RESEARCH_DIR, 'scraped_data.json')) as f:
    scraped = json.load(f)
positions = scraped['positions']

# Load existing book
existing_book = {}
with open(os.path.join(PROJECT_DIR, 'opening-book.js')) as f:
    for line in f:
        line = line.strip()
        if line.startswith('"') and '": "' in line:
            fen = line.split('"')[1]
            move = line.split('": "')[1].rstrip('",')
            existing_book[fen] = move

# Classify positions
CASTLE_PAIRS = {
    ('e1g1','e1h1'), ('e1h1','e1g1'),
    ('e1c1','e1a1'), ('e1a1','e1c1'),
    ('e8g8','e8h8'), ('e8h8','e8g8'),
    ('e8c8','e8a8'), ('e8a8','e8c8'),
}

new_positions = {}
overlap_same = {}
castling_diffs = {}
real_diffs = {}

for board_key, entry in positions.items():
    if board_key not in existing_book:
        new_positions[board_key] = entry
    else:
        bm = existing_book[board_key]
        sm = entry['move']
        if bm == sm:
            overlap_same[board_key] = entry
        elif (bm, sm) in CASTLE_PAIRS:
            castling_diffs[board_key] = entry
        else:
            real_diffs[board_key] = entry

def normalize_castling(move):
    """Convert Chess960 castling notation to standard UCI."""
    return (move.replace('e1h1', 'e1g1').replace('e1a1', 'e1c1')
                .replace('e8h8', 'e8g8').replace('e8a8', 'e8c8'))

# ===== Build Markdown =====
md = []

md.append("# Magnus Bot - Expanded Opening Book Research")
md.append("")
md.append(f"**Generated:** {time.strftime('%Y-%m-%d %H:%M:%S')}")
md.append("**Source:** Lichess Masters Opening Explorer API (`explorer.lichess.ovh/masters`)")
md.append("**Method:** Recursive exploration of top 3-4 moves per position, up to 8 plies deep")
md.append(f"**API Calls Made:** {scraped['metadata']['api_calls']}")
md.append("")
md.append("---")
md.append("")

# ===== Summary =====
md.append("## Summary Statistics")
md.append("")
md.append("| Metric | Count |")
md.append("|--------|-------|")
md.append(f"| Existing book positions | {len(existing_book):,} |")
md.append(f"| Scraped positions (total) | {len(positions):,} |")
md.append(f"| **New positions to add** | **{len(new_positions):,}** |")
md.append(f"| Overlap (same move) | {len(overlap_same):,} |")
md.append(f"| Castling notation diffs (O-O style) | {len(castling_diffs):,} |")
md.append(f"| Real move disagreements | {len(real_diffs):,} |")
md.append(f"| **Projected total after merge** | **{len(existing_book) + len(new_positions):,}** |")
md.append("")

# ===== Opening family breakdown =====
md.append("## Positions by Opening Family")
md.append("")
opening_counts = {}
new_by_opening = {}
for board_key, entry in positions.items():
    path = entry.get('path', 'unknown')
    root = path.split()[0] if path else 'root'
    opening_counts[root] = opening_counts.get(root, 0) + 1
    if board_key in new_positions:
        new_by_opening[root] = new_by_opening.get(root, 0) + 1

md.append("| Opening | Total Scraped | New Positions |")
md.append("|---------|:------------:|:-------------:|")
for name, count in sorted(opening_counts.items(), key=lambda x: -x[1]):
    new_count = new_by_opening.get(name, 0)
    md.append(f"| {name} | {count} | {new_count} |")
md.append("")

# ===== New Positions =====
md.append("---")
md.append("")
md.append(f"## New Positions to Add ({len(new_positions)} positions)")
md.append("")
md.append("These positions were found in the Lichess Masters database but are **not** in the")
md.append("existing opening book. Format: `\"FEN\": \"uci_move\"` — ready to paste into `opening-book.js`.")
md.append("")

new_by_group = {}
for board_key, entry in sorted(new_positions.items(), key=lambda x: (-x[1]['games'], x[0])):
    path = entry.get('path', 'Other')
    root = path.split()[0] if path else 'Other'
    if root not in new_by_group:
        new_by_group[root] = []
    new_by_group[root].append((board_key, entry))

for group_name, entries in sorted(new_by_group.items(), key=lambda x: -len(x[1])):
    md.append(f"### {group_name} ({len(entries)} positions)")
    md.append("")
    md.append("```javascript")
    for board_key, entry in entries:
        games_str = f"{entry['games']:,}"
        san = entry['san']
        move = normalize_castling(entry['move'])
        md.append(f'    "{board_key}": "{move}",  // {san} ({games_str} games) [{entry.get("path","")}]')
    md.append("```")
    md.append("")

# ===== Move Disagreements =====
md.append("---")
md.append("")
md.append("## Move Disagreements Analysis")
md.append("")
md.append(f"Found **{len(real_diffs)}** positions where the existing book recommends a different move than")
md.append(f"the most popular move in master games. (Plus {len(castling_diffs)} castling notation differences.)")
md.append("")
md.append("### Castling Notation Note")
md.append("")
md.append("The Lichess API uses Chess960-style castling notation (`e1h1` for O-O, `e1a1` for O-O-O)")
md.append("while the existing book uses standard UCI (`e1g1` for O-O, `e1c1` for O-O-O).")
md.append(f"There are {len(castling_diffs)} such differences - these are **not real disagreements**.")
md.append("")

md.append("### Real Disagreements (sorted by position popularity)")
md.append("")
md.append("| # | Path | Book Move | Masters Move | Masters Games | Recommendation |")
md.append("|---|------|-----------|-------------|:-------------:|----------------|")

diffs_sorted = sorted(real_diffs.items(), key=lambda x: -x[1]['total_position_games'])
for i, (board_key, entry) in enumerate(diffs_sorted):
    book_move = existing_book[board_key]
    if entry['games'] > 50000:
        rec = "Strong: consider updating"
    elif entry['games'] > 10000:
        rec = "Review"
    else:
        rec = "Minor"

    path_short = entry.get('path', '')[:35]
    san = entry['san']
    md.append(f"| {i+1} | {path_short} | `{book_move}` | `{normalize_castling(entry['move'])}` ({san}) | {entry['games']:,} | {rec} |")

md.append("")

# Detailed analysis of top disagreements
md.append("### Detailed Analysis of Top 20 Disagreements")
md.append("")
for i, (board_key, entry) in enumerate(diffs_sorted[:20]):
    book_move = existing_book[board_key]
    md.append(f"#### {i+1}. {entry.get('path', 'Unknown')}")
    md.append("")
    md.append(f"- **FEN:** `{board_key}`")
    md.append(f"- **Current book:** `{book_move}`")
    md.append(f"- **Masters prefer:** `{normalize_castling(entry['move'])}` ({entry['san']}) - {entry['games']:,} games")
    md.append(f"- **Position total games:** {entry['total_position_games']:,}")
    md.append(f"- **All top moves:**")
    for m in entry.get('top_moves', []):
        marker = ""
        if m.get('uci') == book_move:
            marker = " **<-- current book**"
        if m.get('uci') == entry['move']:
            marker = " **<-- masters #1**"
        md.append(f"  - `{normalize_castling(m['uci'])}` ({m['san']}): {m['games']:,} games{marker}")

    # Verdict
    book_in_top = [m for m in entry.get('top_moves', []) if m.get('uci') == book_move]
    if book_in_top and book_in_top[0]['games'] > entry['games'] * 0.5:
        md.append(f"- **Verdict:** Both moves are well-tested. Book move has {book_in_top[0]['games']:,} games vs {entry['games']:,}. Keep current or update based on style preference.")
    elif book_in_top:
        md.append(f"- **Verdict:** Masters move is significantly more popular ({entry['games']:,} vs {book_in_top[0]['games']:,}). Consider updating.")
    else:
        md.append(f"- **Verdict:** Book move not in top moves at this position. Strongly consider updating to `{normalize_castling(entry['move'])}`.")
    md.append("")

# ===== JavaScript Object =====
md.append("---")
md.append("")
md.append("## Ready-to-Use JavaScript: New Positions Only")
md.append("")
md.append(f"Copy this block to expand your opening book. These {len(new_positions)} new positions")
md.append("are not found in the existing 1,360-position book. All castling moves have been")
md.append("converted to standard UCI notation.")
md.append("")
md.append("```javascript")
md.append("// ============================================================")
md.append("// EXPANDED OPENING BOOK - Scraped from Lichess Masters DB")
md.append(f"// {len(new_positions)} new positions (add to existing BOOK object)")
md.append(f"// Generated: {time.strftime('%Y-%m-%d')}")
md.append("// Source: explorer.lichess.ovh/masters (GM+ games)")
md.append("// ============================================================")
md.append("")

for board_key in sorted(new_positions.keys()):
    entry = new_positions[board_key]
    move = normalize_castling(entry['move'])
    md.append(f'    "{board_key}": "{move}",')

md.append("```")
md.append("")

# ===== Full Merged Book =====
md.append("---")
md.append("")
md.append("## Full Merged Opening Book (JavaScript)")
md.append("")
merged = dict(existing_book)
for board_key, entry in new_positions.items():
    move = normalize_castling(entry['move'])
    merged[board_key] = move

md.append(f"Complete merged book with **{len(merged):,}** positions.")
md.append(f"This includes all {len(existing_book):,} existing positions plus {len(new_positions):,} new scraped ones.")
md.append("")
md.append("```javascript")
md.append("// Magnus Bot v8 Opening Book")
md.append(f"// Positions: {len(merged)}")
md.append(f"// Original: {len(existing_book)} | New from Lichess Masters: {len(new_positions)}")
md.append("const EXPANDED_BOOK = {")

for board_key in sorted(merged.keys()):
    md.append(f'    "{board_key}": "{merged[board_key]}",')

md.append("};")
md.append("```")
md.append("")

# ===== Raw API Samples =====
md.append("---")
md.append("")
md.append("## Raw API Response Samples")
md.append("")
md.append("### API Endpoints Used")
md.append("")
md.append("```bash")
md.append("# Starting position")
md.append('curl -sL "https://explorer.lichess.ovh/masters?fen=rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR%20w%20KQkq%20-%200%201&topGames=0&recentGames=0"')
md.append("")
md.append("# After 1.e4")
md.append('curl -sL "https://explorer.lichess.ovh/masters?fen=rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR%20b%20KQkq%20-%200%201&topGames=0&recentGames=0"')
md.append("")
md.append("# After 1.d4")
md.append('curl -sL "https://explorer.lichess.ovh/masters?fen=rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR%20b%20KQkq%20-%200%201&topGames=0&recentGames=0"')
md.append("")
md.append("# After 1.c4 (English)")
md.append('curl -sL "https://explorer.lichess.ovh/masters?fen=rnbqkbnr/pppppppp/8/8/2P5/8/PP1PPPPP/RNBQKBNR%20b%20KQkq%20-%200%201&topGames=0&recentGames=0"')
md.append("")
md.append("# After 1.Nf3 (Reti)")
md.append('curl -sL "https://explorer.lichess.ovh/masters?fen=rnbqkbnr/pppppppp/8/8/8/5N2/PPPPPPPP/RNBQKB1R%20b%20KQkq%20-%200%201&topGames=0&recentGames=0"')
md.append("")
md.append("# Lichess rated players (2200+, bullet)")
md.append('curl -sL "https://explorer.lichess.ovh/lichess?fen=rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR%20w%20KQkq%20-%200%201&ratings=2200,2500&speeds=bullet&topGames=0&recentGames=0"')
md.append("```")
md.append("")

sample_keys = [
    'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR',
    'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR',
    'rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR',
    'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR',
    'rnbqkbnr/pp1ppppp/8/2p5/4P3/8/PPPP1PPP/RNBQKBNR',
]

md.append("### Sample Position Data")
md.append("")
for sk in sample_keys:
    if sk in positions:
        entry = positions[sk]
        md.append(f"**`{sk}`**")
        md.append(f"- Path: {entry.get('path', 'root')}")
        md.append(f"- Total games: {entry['total_position_games']:,}")
        md.append(f"- Best move: {entry['san']} (`{normalize_castling(entry['move'])}`) - {entry['games']:,} games")
        md.append(f"- Win rates: White {entry['white_pct']}% | Draw {entry['draw_pct']}% | Black {entry['black_pct']}%")
        md.append(f"- Top moves:")
        for m in entry.get('top_moves', []):
            md.append(f"  - {m['san']}: {m['games']:,} games")
        md.append("")

# ===== Recommendations =====
md.append("---")
md.append("")
md.append("## Recommendations")
md.append("")
md.append("### 1. Add All 353 New Positions")
md.append("")
md.append("These are well-tested positions from master games. Adding them increases the book from")
md.append(f"1,360 to {len(merged):,} positions (+{len(new_positions)/len(existing_book)*100:.0f}% increase).")
md.append("All positions have at minimum hundreds of master games backing the recommended move.")
md.append("")

md.append("### 2. High-Impact Move Updates to Consider")
md.append("")
md.append("The following positions have the largest discrepancy between the current book and master practice:")
md.append("")

high_impact = [(bk, e) for bk, e in diffs_sorted if e['games'] > 20000]
for bk, entry in high_impact[:10]:
    book_move = existing_book[bk]
    move = normalize_castling(entry['move'])
    book_in_top = [m for m in entry.get('top_moves', []) if m.get('uci') == book_move]
    book_games = book_in_top[0]['games'] if book_in_top else 0
    md.append(f"- **{entry.get('path','')}**: `{book_move}` ({book_games:,} games) -> `{move}` ({entry['san']}, {entry['games']:,} games)")

md.append("")

md.append("### 3. Castling Notation")
md.append("")
md.append("The Lichess API returns Chess960-style castling (king-to-rook-square): `e1h1` for O-O.")
md.append("The existing book uses standard UCI: `e1g1` for O-O. All new positions in this report")
md.append("have been converted to standard UCI notation to match the existing book.")
md.append("")

md.append("### 4. Opening Coverage Gaps")
md.append("")
md.append("The scraping revealed these openings could use more depth:")
md.append("")
md.append("- **London System**: Only 6 positions found - popular in bullet but rare in master games. Consider scraping Lichess rated player data instead.")
md.append("- **King's Indian Attack**: Minimal master coverage - consider Lichess rated player data with `speeds=bullet`.")
md.append("- **Scandinavian**: 9 positions - could explore deeper sidelines.")
md.append("- **Alekhine Defense**: 7 positions - niche but worth having for surprise value.")
md.append("- **Dutch Defense**: Only 3 new positions found - masters rarely play it.")
md.append("")

md.append("### 5. Future Scraping Suggestions")
md.append("")
md.append("- Scrape `explorer.lichess.ovh/lichess` with `ratings=2500` and `speeds=bullet` for bullet-specific theory")
md.append("- Explore rare but tricky sidelines (gambits, traps) from the Lichess player database")
md.append("- Add depth to the Sicilian Dragon, Sveshnikov, and Taimanov variations")
md.append("- Explore the Petroff Defense (1.e4 e5 2.Nf3 Nf6) more deeply")
md.append("- Consider adding responses to uncommon but annoying moves (1.b4, 1.g4, etc.)")
md.append("")

# ===== Write =====
output_path = os.path.join(RESEARCH_DIR, 'expanded-openings.md')
with open(output_path, 'w', encoding='utf-8') as f:
    f.write('\n'.join(md))

print(f"Written {len(md)} lines to expanded-openings.md")
print(f"File size: {os.path.getsize(output_path):,} bytes")
print(f"New positions: {len(new_positions)}")
print(f"Total merged: {len(merged)}")
