/**
 * Medidor horizontal simétrico de patinada/derrape — abajo al centro.
 * Centro = 0 (agarre total). Se desplaza hacia el lado del derrape según `slipDir`.
 */
export function drawSlipGauge(
  ctx: CanvasRenderingContext2D,
  slipRatio: number, // 0..1 (1 = umbral de salida de pista)
  slipDir: number, // -1 izquierda, 0 recto, +1 derecha
  isOffTrack: boolean,
  canvasW: number,
  canvasH: number,
): void {
  const panelW = 246;
  const panelH = 56;
  const x0 = Math.round(canvasW * 0.5 - panelW / 2);
  const y0 = canvasH - panelH - 74; // espacio limpio sobre la barra inferior verde

  const trackPad = 14;
  const trackX = x0 + trackPad;
  const trackY = y0 + 26;
  const trackW = panelW - trackPad * 2;
  const trackH = 16;
  const centerX = Math.round(trackX + trackW / 2);
  const halfW = trackW / 2;

  const clamped = Math.max(0, Math.min(1, isOffTrack ? 1 : slipRatio));
  const dir = slipDir === 0 ? 0 : Math.sign(slipDir);

  ctx.save();
  ctx.imageSmoothingEnabled = false;

  // Fondo panel pixel art
  ctx.fillStyle = 'rgba(16, 24, 40, 0.92)';
  ctx.fillRect(x0, y0, panelW, panelH);
  ctx.strokeStyle = isOffTrack ? '#ef4444' : clamped > 0.72 ? '#f59e0b' : '#ffffff';
  ctx.lineWidth = 3;
  ctx.strokeRect(x0, y0, panelW, panelH);

  // Etiqueta superior
  ctx.font = '8px "Press Start 2P", monospace';
  ctx.textAlign = 'center';
  ctx.fillStyle = isOffTrack ? '#f87171' : '#cbd5e1';
  ctx.fillText(isOffTrack ? '¡DERRAPE MÁX!' : 'PATINADA / AGARRE', x0 + panelW / 2, y0 + 13);

  // Pista interior de la barra
  ctx.fillStyle = '#0b0e14';
  ctx.fillRect(trackX, trackY, trackW, trackH);

  // Marcas sutiles de zona amarilla y roja en ambos extremos
  ctx.fillStyle = 'rgba(239, 68, 68, 0.28)';
  ctx.fillRect(trackX, trackY, Math.round(halfW * 0.25), trackH);
  ctx.fillRect(trackX + trackW - Math.round(halfW * 0.25), trackY, Math.round(halfW * 0.25), trackH);
  ctx.fillStyle = 'rgba(250, 204, 21, 0.22)';
  ctx.fillRect(trackX + Math.round(halfW * 0.25), trackY, Math.round(halfW * 0.28), trackH);
  ctx.fillRect(trackX + trackW - Math.round(halfW * 0.53), trackY, Math.round(halfW * 0.28), trackH);

  // Relleno desde el centro hacia el lado del derrape
  if (clamped > 0.02 && dir !== 0) {
    const fillW = Math.round(halfW * clamped);
    const barColor =
      clamped >= 0.75 ? '#ef4444' : clamped >= 0.42 ? '#facc15' : '#22c55e';
    ctx.fillStyle = barColor;
    if (dir > 0) {
      ctx.fillRect(centerX, trackY + 2, fillW, trackH - 4);
    } else {
      ctx.fillRect(centerX - fillW, trackY + 2, fillW, trackH - 4);
    }
  }

  // Borde del carril de la barra
  ctx.strokeStyle = '#64748b';
  ctx.lineWidth = 2;
  ctx.strokeRect(trackX, trackY, trackW, trackH);

  // Línea central fija = 0 (agarre total)
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(centerX - 1, trackY - 3, 2, trackH + 6);

  // Indicador / aguja móvil
  const markerX = Math.round(centerX + dir * halfW * clamped);
  ctx.fillStyle =
    clamped >= 0.75 ? '#ef4444' : clamped >= 0.42 ? '#fde047' : '#ffffff';
  ctx.fillRect(markerX - 3, trackY - 2, 6, trackH + 4);
  ctx.strokeStyle = '#0b0e14';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(markerX - 3, trackY - 2, 6, trackH + 4);

  // Pequeños marcadores L / 0 / R
  ctx.font = '11px "VT323", monospace';
  ctx.fillStyle = '#94a3b8';
  ctx.textAlign = 'left';
  ctx.fillText('IZQ', trackX, y0 + panelH - 3);
  ctx.textAlign = 'center';
  ctx.fillText('0', centerX, y0 + panelH - 3);
  ctx.textAlign = 'right';
  ctx.fillText('DER', trackX + trackW, y0 + panelH - 3);

  ctx.restore();
}
