// FAKE_SUI_IMPL picks the stand-in: "static" (default) returns canned
// objects for the structured-content test; "lagging" models a fullnode whose
// reads trail execution, for the write-visibility test.
const fakeImplementationFile = process.env.FAKE_SUI_IMPL === "lagging" ? "./fake-sui-lagging.mjs" : "./fake-sui-compat.mjs";
const fakeSuiCompatUrl = new URL(fakeImplementationFile, import.meta.url).href;

export async function resolve(specifier, context, nextResolve) {
  if (specifier === "./sui-compat.mjs" && context.parentURL?.endsWith("/index.mjs")) {
    return { url: fakeSuiCompatUrl, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}
