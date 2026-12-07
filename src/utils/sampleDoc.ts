/**
 * Generates a realistic patterned Turkish/English sample project summary card
 * (with geometric background waves, subtle grid texture, and crisp Turkish &
 * English fields) so the user can test OCR, pattern-preserving redaction, and
 * text editing right away.
 */
export function generateSamplePatternedDocument(): {
  dataUrl: string;
  width: number;
  height: number;
} {
  const width = 1200;
  const height = 820;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  // Soft warm official paper base gradient
  const grad = ctx.createLinearGradient(0, 0, width, height);
  grad.addColorStop(0, '#eef5ef');
  grad.addColorStop(0.5, '#e6f0eb');
  grad.addColorStop(1, '#e1ebea');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Subtle guilloché wavy security background pattern
  ctx.save();
  ctx.strokeStyle = 'rgba(20, 118, 108, 0.13)';
  ctx.lineWidth = 1.4;
  for (let row = -40; row < height + 40; row += 16) {
    ctx.beginPath();
    for (let x = 0; x <= width; x += 8) {
      const y = row + Math.sin(x * 0.018 + row * 0.04) * 14 + Math.cos(x * 0.007) * 6;
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  // Secondary cross-wave security lines
  ctx.strokeStyle = 'rgba(56, 110, 158, 0.08)';
  ctx.lineWidth = 1.1;
  for (let col = -40; col < width + 40; col += 28) {
    ctx.beginPath();
    for (let y = 0; y <= height; y += 10) {
      const x = col + Math.sin(y * 0.02 + col * 0.03) * 12;
      if (y === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  // Subtle central circular guilloché rosette watermark
  ctx.translate(width * 0.62, height * 0.56);
  ctx.strokeStyle = 'rgba(15, 118, 110, 0.10)';
  ctx.lineWidth = 1.2;
  for (let r = 60; r <= 220; r += 22) {
    ctx.beginPath();
    for (let a = 0; a <= Math.PI * 2 + 0.05; a += 0.05) {
      const rad = r + Math.sin(a * 12) * 8;
      const px = Math.cos(a) * rad;
      const py = Math.sin(a) * rad;
      if (a === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.stroke();
  }
  ctx.restore();

  // Outer document border frame
  ctx.strokeStyle = '#1f5f5b';
  ctx.lineWidth = 4;
  ctx.strokeRect(36, 36, width - 72, height - 72);
  ctx.strokeStyle = 'rgba(31, 95, 91, 0.4)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(46, 46, width - 92, height - 92);

  // Header band
  ctx.fillStyle = 'rgba(19, 78, 74, 0.09)';
  ctx.fillRect(48, 48, width - 96, 108);

  // Header text (Turkish & English)
  ctx.fillStyle = '#163d3b';
  ctx.font = 'bold 34px Arial, Helvetica, sans-serif';
  ctx.fillText('ÖRNEK PROJE BELGESİ / SAMPLE BRIEF CARD', 84, 104);
  ctx.font = '600 21px Arial, Helvetica, sans-serif';
  ctx.fillStyle = '#2d5a57';
  ctx.fillText('TEST AMAÇLI DESENLİ BELGE - DEMO DOCUMENT', 84, 138);

  // Field rows with clear Turkish + English labels and values
  const rows: Array<[string, string, string, string]> = [
    ['PROJE KODU / CODE', 'DFX-2026-01', 'SÜRÜM / RELEASE', 'v1.0.0'],
    ['EKİP / TEAM', 'ATLAS DESIGN LAB', 'KATEGORİ / TYPE', 'TEKNİK ÖZET'],
    ['SORUMLU / LEAD', 'DENİZ KAYA', 'ŞEHİR / CITY', 'İSTANBUL'],
    ['BELGE NO / DOC ID', 'DEMO-2026-4091', 'DURUM / STATUS', 'TASLAK / DRAFT']
  ];

  let y = 238;
  for (const [l1, v1, l2, v2] of rows) {
    // Label
    ctx.fillStyle = '#335c59';
    ctx.font = '600 20px Arial, Helvetica, sans-serif';
    ctx.fillText(l1, 86, y);
    ctx.fillText(l2, 680, y);

    // Value
    ctx.fillStyle = '#18222f';
    ctx.font = 'bold 34px Arial, Helvetica, sans-serif';
    ctx.fillText(v1, 86, y + 46);
    ctx.fillText(v2, 680, y + 46);

    // Subtle divider
    ctx.strokeStyle = 'rgba(31, 95, 91, 0.18)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(80, y + 72);
    ctx.lineTo(width - 80, y + 72);
    ctx.stroke();

    y += 124;
  }

  // Footer note
  ctx.fillStyle = '#2b4c49';
  ctx.font = '20px Arial, Helvetica, sans-serif';
  ctx.fillText('NOT: Herhangi bir metne tıklayarak düzenleyebilir veya silebilirsiniz.', 86, 742);

  // Add tiny realistic paper grain noise
  const imgData = ctx.getImageData(0, 0, width, height);
  const d = imgData.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (Math.random() - 0.5) * 8;
    d[i] = Math.max(0, Math.min(255, d[i] + n));
    d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n));
    d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n));
  }
  ctx.putImageData(imgData, 0, 0);

  return {
    dataUrl: canvas.toDataURL('image/png'),
    width,
    height
  };
}
