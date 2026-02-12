#!/usr/bin/env python3
"""
Lichess Masters Opening Explorer - Recursive Scraper
Builds an opening tree by following top moves from each position.
"""

import json
import time
import urllib.request
import urllib.parse
import sys
import os
import hashlib

API_BASE = "https://explorer.lichess.ovh/masters"
LICHESS_API = "https://explorer.lichess.ovh/lichess"
CACHE_DIR = os.path.join(os.path.dirname(__file__), "api_cache")
OUTPUT_FILE = os.path.join(os.path.dirname(__file__), "scraped_data.json")

os.makedirs(CACHE_DIR, exist_ok=True)

# Rate limiting
DELAY = 1.1  # seconds between requests
last_request_time = 0
total_api_calls = 0

def rate_limited_fetch(url):
    """Fetch URL with rate limiting and caching."""
    global last_request_time, total_api_calls

    # Check cache
    cache_key = hashlib.md5(url.encode()).hexdigest()
    cache_file = os.path.join(CACHE_DIR, f"{cache_key}.json")

    if os.path.exists(cache_file):
        with open(cache_file, 'r') as f:
            return json.load(f)

    # Rate limit
    elapsed = time.time() - last_request_time
    if elapsed < DELAY:
        time.sleep(DELAY - elapsed)

    try:
        req = urllib.request.Request(url, headers={
            'Accept': 'application/json',
            'User-Agent': 'MagnusBot-OpeningResearch/1.0'
        })
        with urllib.request.urlopen(req, timeout=15) as resp:
            data = json.loads(resp.read().decode())
        last_request_time = time.time()
        total_api_calls += 1

        # Cache it
        with open(cache_file, 'w') as f:
            json.dump(data, f)

        return data
    except Exception as e:
        print(f"  [ERROR] {e} for {url[:100]}...", file=sys.stderr)
        last_request_time = time.time()
        return None

def fetch_masters(fen, top_games=0, recent_games=0):
    """Fetch from Lichess masters database."""
    encoded_fen = urllib.parse.quote(fen)
    url = f"{API_BASE}?fen={encoded_fen}&topGames={top_games}&recentGames={recent_games}"
    return rate_limited_fetch(url)

def fetch_lichess_rated(fen, ratings="2200,2500", speeds="bullet,blitz"):
    """Fetch from Lichess player games database."""
    encoded_fen = urllib.parse.quote(fen)
    url = f"{LICHESS_API}?fen={encoded_fen}&ratings={ratings}&speeds={speeds}&topGames=0&recentGames=0"
    return rate_limited_fetch(url)

# ========== Chess move application (minimal FEN updater) ==========
# We need to apply UCI moves to FEN to get the resulting position.
# This is a simplified chess move applier.

def parse_fen(fen):
    parts = fen.split(' ')
    board = parts[0]
    turn = parts[1]
    castling = parts[2]
    en_passant = parts[3]
    halfmove = int(parts[4])
    fullmove = int(parts[5])

    # Parse board into 8x8 array
    rows = board.split('/')
    grid = []
    for row in rows:
        r = []
        for ch in row:
            if ch.isdigit():
                r.extend(['.'] * int(ch))
            else:
                r.append(ch)
        grid.append(r)

    return grid, turn, castling, en_passant, halfmove, fullmove

def grid_to_fen_board(grid):
    rows = []
    for row in grid:
        fen_row = ''
        empty = 0
        for sq in row:
            if sq == '.':
                empty += 1
            else:
                if empty > 0:
                    fen_row += str(empty)
                    empty = 0
                fen_row += sq
        if empty > 0:
            fen_row += str(empty)
        rows.append(fen_row)
    return '/'.join(rows)

def apply_uci_move(fen, uci_move):
    """Apply a UCI move to a FEN and return the new FEN."""
    grid, turn, castling, en_passant, halfmove, fullmove = parse_fen(fen)

    from_col = ord(uci_move[0]) - ord('a')
    from_row = 8 - int(uci_move[1])
    to_col = ord(uci_move[2]) - ord('a')
    to_row = 8 - int(uci_move[3])
    promotion = uci_move[4] if len(uci_move) == 5 else None

    piece = grid[from_row][from_col]
    captured = grid[to_row][to_col]

    # Determine if pawn move or capture for halfmove clock
    is_pawn = piece.lower() == 'p'
    is_capture = captured != '.'

    # Handle en passant capture
    new_en_passant = '-'
    if is_pawn and to_col != from_col and captured == '.':
        # En passant capture
        grid[from_row][to_col] = '.'  # Remove captured pawn
        is_capture = True

    # Handle pawn double push (set en passant square)
    if is_pawn and abs(from_row - to_row) == 2:
        ep_row = (from_row + to_row) // 2
        new_en_passant = chr(ord('a') + from_col) + str(8 - ep_row)

    # Move the piece
    grid[from_row][from_col] = '.'
    if promotion:
        promo_piece = promotion.upper() if turn == 'w' else promotion.lower()
        grid[to_row][to_col] = promo_piece
    else:
        grid[to_row][to_col] = piece

    # Handle castling moves
    if piece.lower() == 'k':
        if from_col == 4 and to_col == 6:  # Kingside
            grid[from_row][7] = '.'
            grid[from_row][5] = 'R' if turn == 'w' else 'r'
        elif from_col == 4 and to_col == 2:  # Queenside
            grid[from_row][0] = '.'
            grid[from_row][3] = 'R' if turn == 'w' else 'r'

    # Update castling rights
    new_castling = castling
    if piece == 'K':
        new_castling = new_castling.replace('K', '').replace('Q', '')
    elif piece == 'k':
        new_castling = new_castling.replace('k', '').replace('q', '')
    if piece == 'R' or captured == 'R':
        if from_row == 7 and from_col == 7 or (captured == 'R' and to_row == 7 and to_col == 7):
            new_castling = new_castling.replace('K', '')
        if from_row == 7 and from_col == 0 or (captured == 'R' and to_row == 7 and to_col == 0):
            new_castling = new_castling.replace('Q', '')
    if piece == 'r' or captured == 'r':
        if from_row == 0 and from_col == 7 or (captured == 'r' and to_row == 0 and to_col == 7):
            new_castling = new_castling.replace('k', '')
        if from_row == 0 and from_col == 0 or (captured == 'r' and to_row == 0 and to_col == 0):
            new_castling = new_castling.replace('q', '')
    if new_castling == '':
        new_castling = '-'

    # Update turn
    new_turn = 'b' if turn == 'w' else 'w'

    # Update clocks
    new_halfmove = 0 if is_pawn or is_capture else halfmove + 1
    new_fullmove = fullmove + 1 if turn == 'b' else fullmove

    board_str = grid_to_fen_board(grid)
    return f"{board_str} {new_turn} {new_castling} {new_en_passant} {new_halfmove} {new_fullmove}"

def fen_board_key(fen):
    """Extract just the board position (no clocks) as used in the opening book."""
    parts = fen.split(' ')
    return parts[0]

# ========== Recursive exploration ==========

collected = {}  # fen_board -> {move, san, games, ...}
exploration_log = []

def explore_position(fen, depth, max_depth, top_n, move_path="", source="masters"):
    """Recursively explore a position and its top moves."""
    if depth >= max_depth:
        return

    board_key = fen_board_key(fen)

    # Skip if already explored at this or deeper level
    if board_key in collected and collected[board_key].get('depth', 999) <= depth:
        return

    # Fetch data
    if source == "masters":
        data = fetch_masters(fen)
    else:
        data = fetch_lichess_rated(fen)

    if not data or 'moves' not in data:
        return

    moves = data['moves']
    if not moves:
        return

    # Sort by total games
    for m in moves:
        m['total'] = m['white'] + m['draws'] + m['black']
    moves.sort(key=lambda x: x['total'], reverse=True)

    total_games = data.get('white', 0) + data.get('draws', 0) + data.get('black', 0)

    # Pick best move (most popular in master games)
    best = moves[0]

    # Record this position
    entry = {
        'fen': fen,
        'board_key': board_key,
        'move': best['uci'],
        'san': best['san'],
        'games': best['total'],
        'total_position_games': total_games,
        'white_pct': round(best['white'] / best['total'] * 100, 1) if best['total'] > 0 else 0,
        'draw_pct': round(best['draws'] / best['total'] * 100, 1) if best['total'] > 0 else 0,
        'black_pct': round(best['black'] / best['total'] * 100, 1) if best['total'] > 0 else 0,
        'depth': depth,
        'path': move_path,
        'source': source,
        'opening': data.get('opening', {}).get('name', '') if data.get('opening') else (
            moves[0].get('opening', {}).get('name', '') if moves[0].get('opening') else ''
        ),
        'top_moves': [
            {'uci': m['uci'], 'san': m['san'], 'games': m['total']}
            for m in moves[:min(6, len(moves))]
        ]
    }
    collected[board_key] = entry

    count = len(collected)
    if count % 20 == 0:
        print(f"  [{count} positions] depth={depth} API calls={total_api_calls} path={move_path}", file=sys.stderr)

    # Recurse into top N moves
    moves_to_explore = moves[:top_n]

    # At deeper levels, require more games to continue exploring
    min_games_threshold = {0: 500, 1: 1000, 2: 2000, 3: 3000, 4: 5000, 5: 8000}
    threshold = min_games_threshold.get(depth, 10000)

    for m in moves_to_explore:
        if m['total'] < threshold:
            continue
        try:
            new_fen = apply_uci_move(fen, m['uci'])
            new_path = f"{move_path} {m['san']}".strip()
            explore_position(new_fen, depth + 1, max_depth, top_n, new_path, source)
        except Exception as e:
            print(f"  [WARN] Failed to apply {m['uci']} to {fen[:40]}: {e}", file=sys.stderr)

def main():
    global collected

    STARTING_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"

    print("=" * 70, file=sys.stderr)
    print("Lichess Masters Opening Explorer - Recursive Scraper", file=sys.stderr)
    print("=" * 70, file=sys.stderr)

    # ===== PHASE 1: Main lines from starting position =====
    print("\n[Phase 1] Exploring from starting position (depth 8, top 4 moves)...", file=sys.stderr)
    explore_position(STARTING_FEN, 0, 8, 4, "", "masters")
    print(f"  Phase 1 complete: {len(collected)} positions, {total_api_calls} API calls", file=sys.stderr)

    # ===== PHASE 2: Key opening positions - go deeper on main lines =====
    key_openings = {
        # After 1.e4 e5
        "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2": ("1.e4 e5", 7, 4),
        # After 1.e4 c5 (Sicilian)
        "rnbqkbnr/pp1ppppp/8/2p5/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2": ("1.e4 c5", 7, 4),
        # After 1.e4 e6 (French)
        "rnbqkbnr/pppp1ppp/4p3/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2": ("1.e4 e6", 6, 3),
        # After 1.e4 c6 (Caro-Kann)
        "rnbqkbnr/pp1ppppp/2p5/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2": ("1.e4 c6", 6, 3),
        # After 1.d4 d5
        "rnbqkbnr/ppp1pppp/8/3p4/3P4/8/PPP1PPPP/RNBQKBNR w KQkq - 0 2": ("1.d4 d5", 7, 4),
        # After 1.d4 Nf6 (Indian)
        "rnbqkb1r/pppppppp/5n2/8/3P4/8/PPP1PPPP/RNBQKBNR w KQkq - 1 2": ("1.d4 Nf6", 7, 4),
        # After 1.c4 e5 (English, Reversed Sicilian)
        "rnbqkbnr/pppp1ppp/8/4p3/2P5/8/PP1PPPPP/RNBQKBNR w KQkq - 0 2": ("1.c4 e5", 6, 3),
        # After 1.c4 Nf6
        "rnbqkb1r/pppppppp/5n2/8/2P5/8/PP1PPPPP/RNBQKBNR w KQkq - 1 2": ("1.c4 Nf6", 6, 3),
        # After 1.Nf3 d5
        "rnbqkbnr/ppp1pppp/8/3p4/8/5N2/PPPPPPPP/RNBQKB1R w KQkq - 0 2": ("1.Nf3 d5", 6, 3),
        # After 1.Nf3 Nf6
        "rnbqkb1r/pppppppp/5n2/8/8/5N2/PPPPPPPP/RNBQKB1R w KQkq - 2 2": ("1.Nf3 Nf6", 6, 3),
        # Italian Game: 1.e4 e5 2.Nf3 Nc6 3.Bc4
        "r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3": ("Italian", 6, 4),
        # Ruy Lopez: 1.e4 e5 2.Nf3 Nc6 3.Bb5
        "r1bqkbnr/pppp1ppp/2n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3": ("Ruy Lopez", 7, 4),
        # Sicilian Najdorf: 1.e4 c5 2.Nf3 d6 3.d4 cxd4 4.Nxd4 Nf6 5.Nc3 a6
        "rnbqkb1r/1p2pppp/p2p1n2/8/3NP3/2N5/PPP2PPP/R1BQKB1R w KQkq - 0 6": ("Najdorf", 6, 4),
        # QGD: 1.d4 d5 2.c4 e6
        "rnbqkbnr/ppp2ppp/4p3/3p4/2PP4/8/PP2PPPP/RNBQKBNR w KQkq - 0 3": ("QGD", 6, 4),
        # KID: 1.d4 Nf6 2.c4 g6
        "rnbqkb1r/pppppp1p/5np1/8/2PP4/8/PP2PPPP/RNBQKBNR w KQkq - 0 3": ("KID", 6, 4),
        # Nimzo-Indian: 1.d4 Nf6 2.c4 e6 3.Nc3 Bb4
        "rnbqk2r/pppp1ppp/4pn2/8/1bPP4/2N5/PP2PPPP/R1BQKBNR w KQkq - 2 4": ("Nimzo-Indian", 6, 4),
        # Slav: 1.d4 d5 2.c4 c6
        "rnbqkbnr/pp2pppp/2p5/3p4/2PP4/8/PP2PPPP/RNBQKBNR w KQkq - 0 3": ("Slav", 6, 3),
        # Grunfeld: 1.d4 Nf6 2.c4 g6 3.Nc3 d5
        "rnbqkb1r/ppp1pp1p/5np1/3p4/2PP4/2N5/PP2PPPP/R1BQKBNR w KQkq - 0 4": ("Grunfeld", 6, 4),
    }

    print(f"\n[Phase 2] Exploring {len(key_openings)} key opening positions...", file=sys.stderr)
    for fen, (name, depth, top_n) in key_openings.items():
        before = len(collected)
        print(f"  Exploring {name}...", file=sys.stderr)
        explore_position(fen, 0, depth, top_n, name, "masters")
        print(f"    +{len(collected) - before} new positions", file=sys.stderr)

    print(f"\n  Phase 2 complete: {len(collected)} total positions, {total_api_calls} API calls", file=sys.stderr)

    # ===== PHASE 3: Lichess high-rated player data for bullet =====
    # Explore positions that masters don't cover well
    bullet_openings = {
        # London System (very popular in bullet)
        "rnbqkbnr/ppp1pppp/8/3p4/3P1B2/8/PPP1PPPP/RN1QKBNR b KQkq - 1 2": ("London System", 5, 3),
        # King's Indian Attack
        "rnbqkbnr/pppppppp/8/8/8/5NP1/PPPPPP1P/RNBQKB1R b KQkq - 0 1": ("KIA", 4, 3),
        # Scotch Game
        "r1bqkbnr/pppp1ppp/2n5/4p3/3PP3/5N2/PPP2PPP/RNBQKB1R b KQkq - 0 3": ("Scotch", 5, 3),
        # Pirc Defense
        "rnbqkbnr/ppp1pppp/3p4/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2": ("Pirc", 5, 3),
        # Scandinavian
        "rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2": ("Scandinavian", 5, 3),
        # Alekhine Defense
        "rnbqkb1r/pppppppp/5n2/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 1 2": ("Alekhine", 5, 3),
        # Benoni
        "rnbqkb1r/pp1ppppp/5n2/2p5/2PP4/8/PP2PPPP/RNBQKBNR w KQkq - 0 3": ("Benoni", 5, 3),
        # Dutch Defense
        "rnbqkbnr/ppppp1pp/8/5p2/3P4/8/PPP1PPPP/RNBQKBNR w KQkq - 0 2": ("Dutch", 5, 3),
        # Catalan
        "rnbqkb1r/pppp1ppp/4pn2/8/2PP4/6P1/PP2PP1P/RNBQKBNR b KQkq - 0 3": ("Catalan", 6, 3),
        # Semi-Slav
        "rnbqkb1r/pp3ppp/2p1pn2/3p4/2PP4/2N2N2/PP2PPPP/R1BQKB1R w KQkq - 0 5": ("Semi-Slav", 5, 3),
    }

    print(f"\n[Phase 3] Exploring {len(bullet_openings)} additional openings (masters DB)...", file=sys.stderr)
    for fen, (name, depth, top_n) in bullet_openings.items():
        before = len(collected)
        print(f"  Exploring {name}...", file=sys.stderr)
        explore_position(fen, 0, depth, top_n, name, "masters")
        print(f"    +{len(collected) - before} new positions", file=sys.stderr)

    # ===== PHASE 4: Lichess rated players for bullet-specific lines =====
    print(f"\n[Phase 4] Exploring bullet-specific lines from Lichess rated players...", file=sys.stderr)
    bullet_specific = {
        STARTING_FEN: ("Start", 5, 4),
    }
    for fen, (name, depth, top_n) in bullet_specific.items():
        before = len(collected)
        print(f"  Exploring {name} (Lichess rated)...", file=sys.stderr)
        explore_position(fen, 0, depth, top_n, name, "lichess")
        print(f"    +{len(collected) - before} new positions", file=sys.stderr)

    # ===== Save results =====
    print(f"\n{'=' * 70}", file=sys.stderr)
    print(f"COMPLETE: {len(collected)} positions from {total_api_calls} API calls", file=sys.stderr)
    print(f"{'=' * 70}", file=sys.stderr)

    output = {
        'metadata': {
            'total_positions': len(collected),
            'api_calls': total_api_calls,
            'timestamp': time.strftime('%Y-%m-%d %H:%M:%S'),
            'sources': ['lichess masters', 'lichess rated'],
        },
        'positions': collected
    }

    with open(OUTPUT_FILE, 'w') as f:
        json.dump(output, f, indent=2)

    print(f"\nSaved to {OUTPUT_FILE}", file=sys.stderr)

    # Also output the book format for easy integration
    book_entries = {}
    for board_key, entry in sorted(collected.items(), key=lambda x: x[1]['games'], reverse=True):
        book_entries[board_key] = entry['move']

    book_file = os.path.join(os.path.dirname(__file__), "scraped_book.json")
    with open(book_file, 'w') as f:
        json.dump(book_entries, f, indent=2)

    print(f"Book format saved to {book_file} ({len(book_entries)} entries)", file=sys.stderr)

if __name__ == '__main__':
    main()
