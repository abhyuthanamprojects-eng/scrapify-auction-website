export function bidLimit(reverse: boolean, starting: number, current: number | null, increment: number) {
  return current == null ? starting : current + (reverse ? -increment : increment);
}

export function validBid(amount: number, limit: number, reverse: boolean) {
  return Number.isFinite(amount) && amount > 0 && Number.isFinite(limit)
    && (reverse ? amount <= limit : amount >= limit);
}

export function positiveNumber(value: string | number) {
  return String(value).trim() !== "" && Number.isFinite(Number(value)) && Number(value) > 0;
}

export function formatBidTime(value: string) {
  const date = new Date(value);
  return value && Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short",
        hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: true }).format(date) + " IST"
    : "—";
}
