import { expect, test } from 'vitest';
import { mergeSettings, settingsDefaults, settingsSchema } from './settings';

test('the defaults are valid', () => expect(settingsSchema.parse(settingsDefaults)).toEqual(settingsDefaults));

test('one bad stored value falls back on its own', () => {
  expect(mergeSettings({ newOrderDays: 14, formDeadline: 'soon' })).toEqual({ ...settingsDefaults, newOrderDays: 14 });
  expect(mergeSettings(null)).toEqual(settingsDefaults);
});

test('links may only go to Google’s document sites', () => {
  const sheetLink = (value: string) => settingsSchema.safeParse({ ...settingsDefaults, sheetLink: value }).success;
  expect([sheetLink(''), sheetLink('https://docs.google.com/x'), sheetLink('https://docs.google.com.evil.example/x'), sheetLink('javascript:alert(1)')]).toEqual([true, true, false, false]);
});
