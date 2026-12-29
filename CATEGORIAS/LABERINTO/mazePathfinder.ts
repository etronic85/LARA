import { MAZE_SIZE, isGoalCell, type CellCoord, type MazeData } from './mazeGen';

export interface OptimalPathResult {
  path: CellCoord[];
  distances: number[][];
}

/**
 * Flood Fill / BFS desde la meta 2×2 hacia todo el laberinto para obtener
 * la ruta óptima más corta desde `(0, 0)` hasta la meta central.
 */
export function computeOptimalPath(maze: MazeData): OptimalPathResult {
  const distances = Array.from({ length: MAZE_SIZE }, () =>
    Array<number>(MAZE_SIZE).fill(Infinity),
  );
  const queue: CellCoord[] = [];

  for (const g of maze.goalCells) {
    distances[g.row][g.col] = 0;
    queue.push({ col: g.col, row: g.row });
  }

  while (queue.length > 0) {
    const cur = queue.shift()!;
    const nextDist = distances[cur.row][cur.col] + 1;
    const w = maze.cells[cur.row][cur.col];

    const neighbors: Array<{ dc: number; dr: number; open: boolean }> = [
      { dc: 0, dr: 1, open: !w.north },
      { dc: 1, dr: 0, open: !w.east },
      { dc: 0, dr: -1, open: !w.south },
      { dc: -1, dr: 0, open: !w.west },
    ];

    for (const n of neighbors) {
      if (!n.open) continue;
      const nc = cur.col + n.dc;
      const nr = cur.row + n.dr;
      if (
        nc >= 0 &&
        nc < MAZE_SIZE &&
        nr >= 0 &&
        nr < MAZE_SIZE &&
        nextDist < distances[nr][nc]
      ) {
        distances[nr][nc] = nextDist;
        queue.push({ col: nc, row: nr });
      }
    }
  }

  // Reconstruir camino desde start (0,0) descendiendo por distancia mínima
  const path: CellCoord[] = [];
  let cur: CellCoord = { col: maze.start.col, row: maze.start.row };
  path.push(cur);

  for (let guard = 0; guard < MAZE_SIZE * MAZE_SIZE; guard++) {
    if (isGoalCell(cur.col, cur.row, maze.goalCells)) break;
    const w = maze.cells[cur.row][cur.col];
    const curDist = distances[cur.row][cur.col];
    if (!Number.isFinite(curDist)) break;

    const candidates: Array<{ col: number; row: number; open: boolean }> = [
      { col: cur.col, row: cur.row + 1, open: !w.north },
      { col: cur.col + 1, row: cur.row, open: !w.east },
      { col: cur.col, row: cur.row - 1, open: !w.south },
      { col: cur.col - 1, row: cur.row, open: !w.west },
    ];

    let best: CellCoord | null = null;
    let bestDist = curDist;
    for (const c of candidates) {
      if (!c.open) continue;
      if (c.col < 0 || c.col >= MAZE_SIZE || c.row < 0 || c.row >= MAZE_SIZE) continue;
      if (distances[c.row][c.col] < bestDist) {
        bestDist = distances[c.row][c.col];
        best = { col: c.col, row: c.row };
      }
    }

    if (!best) break;
    cur = best;
    path.push(cur);
  }

  return { path, distances };
}

/**
 * Simula el algoritmo clásico de seguidor de pared (Mano Derecha o Mano Izquierda)
 * desde (0,0) hasta la meta para compararlo visualmente con la ruta óptima (BFS).
 */
export function computeWallFollowerPath(
  maze: MazeData,
  hand: 'right' | 'left',
): CellCoord[] {
  // Direcciones: 0 = Norte (+row), 1 = Este (+col), 2 = Sur (-row), 3 = Oeste (-col)
  const dc = [0, 1, 0, -1];
  const dr = [1, 0, -1, 0];
  const isOpen = (col: number, row: number, dir: number): boolean => {
    const w = maze.cells[row][col];
    if (dir === 0) return !w.north;
    if (dir === 1) return !w.east;
    if (dir === 2) return !w.south;
    return !w.west;
  };

  let col = maze.start.col;
  let row = maze.start.row;
  let dir = !maze.cells[row][col].north ? 0 : 1;
  const path: CellCoord[] = [{ col, row }];
  const maxSteps = MAZE_SIZE * MAZE_SIZE * 4;
  const order = hand === 'right' ? [1, 0, 3, 2] : [3, 0, 1, 2];

  for (let step = 0; step < maxSteps; step++) {
    if (maze.goalCells.some((g) => g.col === col && g.row === row)) {
      break;
    }
    let moved = false;
    for (const turn of order) {
      const nextDir = (dir + turn) % 4;
      if (isOpen(col, row, nextDir)) {
        col += dc[nextDir];
        row += dr[nextDir];
        dir = nextDir;
        path.push({ col, row });
        moved = true;
        break;
      }
    }
    if (!moved) break;
  }

  return path;
}
