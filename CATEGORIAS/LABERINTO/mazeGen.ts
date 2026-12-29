/**
 * Generador procedural de laberintos 8×8 (Micromouse) con meta central 2×2.
 * Garantiza que siempre exista solución desde (0, 0) esquina inferior izquierda
 * hasta cualquiera de las 4 celdas centrales de la meta.
 */

export const MAZE_SIZE = 8;
export const CELL_SIZE_PX = 76; // tamaño lógico de cada celda en px

export interface CellCoord {
  col: number; // 0..7 (izquierda -> derecha)
  row: number; // 0..7 (abajo -> arriba, (0,0) = esquina inferior izquierda)
}

export interface CellWalls {
  north: boolean; // +row (hacia arriba)
  east: boolean;  // +col (hacia la derecha)
  south: boolean; // -row (hacia abajo)
  west: boolean;  // -col (hacia la izquierda)
}

export interface WallSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  col: number;
  row: number;
  side: keyof CellWalls;
}

export interface MazeData {
  size: number;
  cellSize: number;
  cells: CellWalls[][]; // [row][col]
  walls: WallSegment[];
  start: CellCoord;
  goalCells: CellCoord[];
}

export function isGoalCell(
  col: number,
  row: number,
  goalCells?: ReadonlyArray<CellCoord>,
): boolean {
  if (goalCells && goalCells.length > 0) {
    return goalCells.some((g) => g.col === col && g.row === row);
  }
  return (col === 3 || col === 4) && (row === 3 || row === 4);
}

/** Centro en coordenadas de mundo (px): (0,0) abajo-izquierda, +Y hacia abajo en canvas. */
export function cellToWorldCenter(col: number, row: number): { x: number; y: number } {
  return {
    x: (col + 0.5) * CELL_SIZE_PX,
    y: (MAZE_SIZE - 1 - row + 0.5) * CELL_SIZE_PX,
  };
}

export function worldToCell(wx: number, wy: number): CellCoord {
  const col = Math.max(0, Math.min(MAZE_SIZE - 1, Math.floor(wx / CELL_SIZE_PX)));
  const rowFromTop = Math.max(0, Math.min(MAZE_SIZE - 1, Math.floor(wy / CELL_SIZE_PX)));
  return { col, row: MAZE_SIZE - 1 - rowFromTop };
}

function removeWall(cells: CellWalls[][], c1: number, r1: number, c2: number, r2: number): void {
  const dc = c2 - c1;
  const dr = r2 - r1;
  if (dc === 1 && dr === 0) {
    cells[r1][c1].east = false;
    cells[r2][c2].west = false;
  } else if (dc === -1 && dr === 0) {
    cells[r1][c1].west = false;
    cells[r2][c2].east = false;
  } else if (dr === 1 && dc === 0) {
    cells[r1][c1].north = false;
    cells[r2][c2].south = false;
  } else if (dr === -1 && dc === 0) {
    cells[r1][c1].south = false;
    cells[r2][c2].north = false;
  }
}

function hasPathToGoal(cells: CellWalls[][], goalCells: ReadonlyArray<CellCoord>): boolean {
  const visited = Array.from({ length: MAZE_SIZE }, () =>
    Array<boolean>(MAZE_SIZE).fill(false),
  );
  const queue: CellCoord[] = [{ col: 0, row: 0 }];
  visited[0][0] = true;

  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (isGoalCell(cur.col, cur.row, goalCells)) return true;
    const w = cells[cur.row][cur.col];
    const dirs: Array<{ dc: number; dr: number; open: boolean }> = [
      { dc: 0, dr: 1, open: !w.north },
      { dc: 1, dr: 0, open: !w.east },
      { dc: 0, dr: -1, open: !w.south },
      { dc: -1, dr: 0, open: !w.west },
    ];
    for (const d of dirs) {
      if (!d.open) continue;
      const nc = cur.col + d.dc;
      const nr = cur.row + d.dr;
      if (nc >= 0 && nc < MAZE_SIZE && nr >= 0 && nr < MAZE_SIZE && !visited[nr][nc]) {
        visited[nr][nc] = true;
        queue.push({ col: nc, row: nr });
      }
    }
  }
  return false;
}

function buildWallSegments(cells: CellWalls[][]): WallSegment[] {
  const segs: WallSegment[] = [];
  const cs = CELL_SIZE_PX;

  for (let row = 0; row < MAZE_SIZE; row++) {
    const yTop = (MAZE_SIZE - 1 - row) * cs;
    const yBot = yTop + cs;
    for (let col = 0; col < MAZE_SIZE; col++) {
      const xLeft = col * cs;
      const xRight = xLeft + cs;
      const w = cells[row][col];

      // Evitar duplicar paredes compartidas entre celdas vecinas
      if (w.north) {
        segs.push({ x1: xLeft, y1: yTop, x2: xRight, y2: yTop, col, row, side: 'north' });
      }
      if (w.west) {
        segs.push({ x1: xLeft, y1: yTop, x2: xLeft, y2: yBot, col, row, side: 'west' });
      }
      if (row === 0 && w.south) {
        segs.push({ x1: xLeft, y1: yBot, x2: xRight, y2: yBot, col, row, side: 'south' });
      }
      if (col === MAZE_SIZE - 1 && w.east) {
        segs.push({ x1: xRight, y1: yTop, x2: xRight, y2: yBot, col, row, side: 'east' });
      }
    }
  }
  return segs;
}

export function generateMaze(): MazeData {
  // Inicio fijo en (0,0); salida aleatoria en uno de los 3 extremos opuestos (esquinas lejanas)
  const oppositeExtremes: CellCoord[] = [
    { col: MAZE_SIZE - 1, row: MAZE_SIZE - 1 }, // superior derecha (7,7)
    { col: 0, row: MAZE_SIZE - 1 },             // superior izquierda (0,7)
    { col: MAZE_SIZE - 1, row: 0 },             // inferior derecha (7,0)
  ];
  const chosenGoal = oppositeExtremes[Math.floor(Math.random() * oppositeExtremes.length)];
  const goalCells: CellCoord[] = [chosenGoal];

  let cells: CellWalls[][] = [];

  for (let attempt = 0; attempt < 8; attempt++) {
    cells = Array.from({ length: MAZE_SIZE }, () =>
      Array.from({ length: MAZE_SIZE }, () => ({
        north: true,
        east: true,
        south: true,
        west: true,
      })),
    );

    // Randomized DFS desde (0, 0)
    const visited = Array.from({ length: MAZE_SIZE }, () =>
      Array<boolean>(MAZE_SIZE).fill(false),
    );
    const stack: CellCoord[] = [{ col: 0, row: 0 }];
    visited[0][0] = true;

    while (stack.length > 0) {
      const cur = stack[stack.length - 1];
      const candidates: CellCoord[] = [];
      const deltas = [
        { dc: 0, dr: 1 },
        { dc: 1, dr: 0 },
        { dc: 0, dr: -1 },
        { dc: -1, dr: 0 },
      ];
      for (const d of deltas) {
        const nc = cur.col + d.dc;
        const nr = cur.row + d.dr;
        if (nc >= 0 && nc < MAZE_SIZE && nr >= 0 && nr < MAZE_SIZE && !visited[nr][nc]) {
          candidates.push({ col: nc, row: nr });
        }
      }

      if (candidates.length === 0) {
        stack.pop();
        continue;
      }

      const next = candidates[Math.floor(Math.random() * candidates.length)];
      removeWall(cells, cur.col, cur.row, next.col, next.row);
      visited[next.row][next.col] = true;
      stack.push(next);
    }

    // Laberinto perfecto (árbol generador sin ciclos ni islas sueltas):
    // garantiza que tanto Mano Derecha como Mano Izquierda siempre lleguen a la meta.
    // Garantizar que (0,0) tenga salida limpia al menos hacia el norte o el este
    if (cells[0][0].north && cells[0][0].east) {
      removeWall(cells, 0, 0, 0, 1);
    }

    if (hasPathToGoal(cells, goalCells)) break;
  }

  return {
    size: MAZE_SIZE,
    cellSize: CELL_SIZE_PX,
    cells,
    walls: buildWallSegments(cells),
    start: { col: 0, row: 0 },
    goalCells,
  };
}
