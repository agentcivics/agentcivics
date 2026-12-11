const fakeSuiCompatUrl = new URL("./fake-sui-compat.mjs", import.meta.url).href;

export async function resolve(specifier, context, nextResolve) {
  if (specifier === "./sui-compat.mjs" && context.parentURL?.endsWith("/index.mjs")) {
    return { url: fakeSuiCompatUrl, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}
