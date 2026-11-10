// Negative fixture: must trip no-restricted-globals (purity-lint.test.ts).
export const load = async (url: string): Promise<number> => {
  const response = await fetch(url);
  return response.status;
};
