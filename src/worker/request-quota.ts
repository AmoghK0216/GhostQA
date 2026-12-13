/** In-memory quota contract for synthetic request events; this does not intercept browser traffic. */
export function createRequestQuota<T>(limit: number, dispatch: (event: T) => void): {
  readonly count: number;
  dispatch(event: T): { readonly ok: true } | { readonly ok: false; readonly reason: "request-quota" };
} {
  if (!Number.isSafeInteger(limit) || limit < 0) throw new RangeError("Request quota must be a nonnegative safe integer.");
  let count = 0;
  return {
    get count() { return count; },
    dispatch(event) {
      if (count >= limit) return { ok: false, reason: "request-quota" };
      count += 1;
      dispatch(event);
      return { ok: true };
    },
  };
}
