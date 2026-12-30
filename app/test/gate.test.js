import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decideGate, parseBand } from '../src/gate.js';

const band = { low: 50, high: 60 };
const fine = (fields) => ({ condition: '問題なし', restingHr: 55, symptomTrend: null, ...fields });
const sore = (fields) => ({ condition: '関節の警告', restingHr: 55, symptomTrend: '同じ', ...fields });

test('passes when the heart rate is in the band and there are no symptoms', () => {
  const result = decideGate({ morning: fine(), previousMorning: null, band });
  assert.equal(result.state, '通過');
  assert.equal(result.heartRate, '帯の中');
  assert.equal(result.symptoms, '症状なし');
  assert.deepEqual(result.reasons, []);
});

test('fails when the heart rate is outside the band, even without symptoms', () => {
  const result = decideGate({ morning: fine({ restingHr: 70 }), previousMorning: null, band });
  assert.equal(result.state, '不通過');
  assert.equal(result.heartRate, '帯の外');
  assert.match(result.reasons.join(), /通常帯の外/);
});

test('without a band or a value, the heart rate is undecided and the symptoms alone decide', () => {
  const noBand = decideGate({ morning: fine(), previousMorning: null, band: null });
  assert.equal(noBand.state, '通過');
  assert.equal(noBand.heartRate, '未判定');
  assert.match(noBand.reasons.join(), /通常帯が profile\.md に無い/);
  assert.match(noBand.reasons.join(), /症状の方向だけで判定/);

  const noValue = decideGate({ morning: fine({ restingHr: null }), previousMorning: null, band });
  assert.equal(noValue.state, '通過');
  assert.match(noValue.reasons.join(), /当日の安静時心拍が無い/);
});

test('a symptom passes only when it is improving against a previous day that had it', () => {
  const previous = sore();
  assert.equal(decideGate({ morning: sore({ symptomTrend: '改善' }), previousMorning: previous, band }).state, '通過');
  for (const symptomTrend of ['同じ', '悪化', '新規']) {
    const result = decideGate({ morning: sore({ symptomTrend }), previousMorning: previous, band });
    assert.equal(result.state, '不通過', symptomTrend);
  }
});

test('a symptom with no symptom the day before is new, whatever the athlete called it', () => {
  const result = decideGate({ morning: sore({ symptomTrend: '改善' }), previousMorning: fine(), band });
  assert.equal(result.symptoms, '新しい症状');
  assert.equal(result.state, '不通過');
  assert.equal(decideGate({ morning: sore({ symptomTrend: '改善' }), previousMorning: null, band }).state, '不通過');
});

test('parseBand reads the profile line and ignores an empty or unmeasured one', () => {
  assert.deepEqual(parseBand('- 安静時心拍の通常帯（朝、起床直後。未測定なら「未測定」）: 52-58\n'), { low: 52, high: 58 });
  assert.deepEqual(parseBand('- 安静時心拍の通常帯: 58〜52'), { low: 52, high: 58 });
  assert.equal(parseBand('- 安静時心拍の通常帯（朝、起床直後。未測定なら「未測定」）: 未測定'), null);
  assert.equal(parseBand('- 安静時心拍の通常帯（朝、起床直後。未測定なら「未測定」）:'), null);
  assert.equal(parseBand(null), null);
});
