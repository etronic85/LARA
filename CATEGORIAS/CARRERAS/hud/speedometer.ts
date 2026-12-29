/**
 * Velocímetro analógico pixel art (0 a 400 cm/s) — abajo a la izquierda.
 * Desacoplado de la física: solo recibe `speed` y `turboActive`.
 */
export function drawSpeedometer(
  ctx: CanvasRenderingContext2D,
  speedCmS: number,
  turboActive: boolean,
  canvasH: number,
): void {
  const panelW = 196;
  const panelH = 114;
  const x0 = 18;
  const y0 = canvasH - panelH - 74; // espacio limpio sobre la barra inferior verde

  const cx = x0 + panelW / 2;
  const cy = y0 + panelH - 22;
  const radius = 66;
  const maxSpeed = 400;
  const clamped = Math.max(0, Math.min(maxSpeed, speedCmS));

  ctx.save();
  ctx.imageSmoothingEnabled = false;

  // Fondo panel retro pixel art
  ctx.fillStyle = 'rgba(16, 24, 40, 0.92)';
  ctx.fillRect(x0, y0, panelW, panelH);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 3;
  ctx.strokeRect(x0, y0, panelW, panelH);

  // Etiqueta superior
  ctx.font = '8px "Press Start 2P", monospace';
  ctx.textAlign = 'center';
  ctx.fillStyle = turboActive ? '#38bdf8' : '#ffe66d';
  ctx.fillText(turboActive ? 'VEL [TURBO]' : 'VELOCÍMETRO', cx, y0 + 13);

  // Arco base (0..300 normal, 300..400 zona roja/naranja de peligro)
  const startA = Math.PI;
  const endA = Math.PI * 2;
  const dangerA = startA + (300 / maxSpeed) * Math.PI;

  ctx.lineWidth = 8;
  ctx.lineCap = 'butt';
  ctx.beginPath();
  ctx.arc(cx, cy, radius, startA, dangerA);
  ctx.strokeStyle = '#334155';
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx, cy, radius, dangerA, startA + (350 / maxSpeed) * Math.PI);
  ctx.strokeStyle = '#f97316';
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx, cy, radius, startA + (350 / maxSpeed) * Math.PI, endA);
  ctx.strokeStyle = '#ef4444';
  ctx.stroke();

  // Marcas y números cada 100 cm/s (con rayitas intermedias cada 50)
  ctx.font = '12px "VT323", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let v = 0; v <= maxSpeed; v += 50) {
    const a = startA + (v / maxSpeed) * Math.PI;
    const isMajor = v % 100 === 0;
    const rOut = radius + 2;
    const rIn = radius - (isMajor ? 10 : 5);
    ctx.beginPath();
    ctx.moveTo(Math.round(cx + Math.cos(a) * rIn), Math.round(cy + Math.sin(a) * rIn));
    ctx.lineTo(Math.round(cx + Math.cos(a) * rOut), Math.round(cy + Math.sin(a) * rOut));
    ctx.strokeStyle = v >= 300 ? '#fca5a5' : '#f8fafc';
    ctx.lineWidth = isMajor ? 2.5 : 1.5;
    ctx.stroke();

    if (isMajor) {
      const lx = Math.round(cx + Math.cos(a) * (radius - 20));
      const ly = Math.round(cy + Math.sin(a) * (radius - 20));
      ctx.fillStyle = v >= 300 ? '#f87171' : '#e2e8f0';
      ctx.fillText(String(v), lx, ly);
    }
  }

  // Aguja / flecha central
  const needleA = startA + (clamped / maxSpeed) * Math.PI;
  const tipX = Math.round(cx + Math.cos(needleA) * (radius - 7));
  const tipY = Math.round(cy + Math.sin(needleA) * (radius - 7));
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(tipX, tipY);
  ctx.strokeStyle = clamped >= 300 ? '#ef4444' : turboActive ? '#38bdf8' : '#ffe600';
  ctx.lineWidth = 3.5;
  ctx.stroke();

  // Centro del dial
  ctx.fillStyle = '#0b0e14';
  ctx.fillRect(cx - 6, cy - 6, 12, 12);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2;
  ctx.strokeRect(cx - 6, cy - 6, 12, 12);

  // Lectura numérica inferior
  ctx.font = '9px "Press Start 2P", monospace';
  ctx.fillStyle = clamped >= 300 ? '#f87171' : '#ffffff';
  ctx.fillText(`${Math.round(clamped)}`, cx, y0 + panelH - 9);

  ctx.restore();
}
