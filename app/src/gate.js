/**
 * The morning gate as a pure function. docs/DOMAIN.md 5.4, after the two-row table in
 * coaching-measurement-return. The app computes the verdict; the coach writes the reduced plan.
 *
 * @typedef {{ low: number, high: number }} Band resting heart rate band from profile.md
 * @typedef {{
 *   state: '通過' | '不通過',
 *   heartRate: '帯の中' | '帯の外' | '未判定',
 *   symptoms: '症状なし' | '改善' | '変化なし' | '悪化' | '新しい症状',
 *   reasons: string[],
 * }} GateResult
 */

const BAND_LINE = /安静時心拍の通常帯[^\n]*?[:：]\s*(\d{2,3})\s*(?:-|–|〜|~|から)\s*(\d{2,3})/;

/**
 * Reads the band from the profile text. Null when the line is empty, says 未測定, or has no two numbers.
 * @param {string | null} profileText
 * @returns {Band | null}
 */
export function parseBand(profileText) {
  const match = profileText?.match(BAND_LINE);
  if (!match) return null;
  const [low, high] = [Number(match[1]), Number(match[2])].sort((a, b) => a - b);
  return { low, high };
}

/**
 * @param {{ morning: import('./contracts.js').MORNING extends infer T ? any : never, previousMorning: any | null, band: Band | null }} input
 * @returns {GateResult}
 */
export function decideGate({ morning, previousMorning, band }) {
  const reasons = [];

  let heartRate = '未判定';
  if (!band) reasons.push('安静時心拍の通常帯が profile.md に無い');
  else if (morning.restingHr === null || morning.restingHr === undefined) reasons.push('当日の安静時心拍が無い');
  else heartRate = morning.restingHr >= band.low && morning.restingHr <= band.high ? '帯の中' : '帯の外';

  let symptoms;
  if (morning.condition === '問題なし') symptoms = '症状なし';
  else if (!previousMorning || previousMorning.condition === '問題なし' || morning.symptomTrend === '新規') symptoms = '新しい症状';
  else if (morning.symptomTrend === '改善') symptoms = '改善';
  else if (morning.symptomTrend === '悪化') symptoms = '悪化';
  else symptoms = '変化なし';

  const heartRateOk = heartRate !== '帯の外';
  const symptomsOk = symptoms === '症状なし' || symptoms === '改善';
  if (!heartRateOk) reasons.push('安静時心拍が通常帯の外');
  if (!symptomsOk) reasons.push(`症状の方向: ${symptoms}`);
  if (heartRate === '未判定' && symptomsOk) reasons.push('症状の方向だけで判定');

  return { state: heartRateOk && symptomsOk ? '通過' : '不通過', heartRate, symptoms, reasons };
}
