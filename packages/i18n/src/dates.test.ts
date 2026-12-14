import { describe, expect, test } from "vitest";
import { formatDate, formatDateTime } from "./dates";

const now = new Date(2026, 11, 14, 9, 0);

describe("日付", () => {
  test("今年の日時は月日と時刻だけ", () => {
    expect(formatDateTime("ja", new Date(2026, 11, 6, 10, 20), now)).toBe("12/06 10:20");
    expect(formatDate("ja", new Date(2026, 11, 6, 10, 20), now)).toBe("12/06");
  });
  test("今年以外は年も出す", () => {
    expect(formatDateTime("ja", new Date(2025, 0, 2, 9, 5), now)).toBe("2025/01/02 09:05");
    expect(formatDate("ja", new Date(2025, 0, 2), now)).toBe("2025/01/02");
  });
  test("英語は英語の形で、24時間で書く", () => {
    expect(formatDateTime("en", new Date(2026, 11, 6, 15, 20), now)).toBe("12/06, 15:20");
    expect(formatDate("en", new Date(2025, 0, 2), now)).toBe("01/02/2025");
  });
});
