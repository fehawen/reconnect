# reconnect

reconnect is a standalone, passive browser for v1 JSON Lines (JSONL) files
produced by the reconnoisseur tool suite. See [ENGINEERING.md](./ENGINEERING.md)
for the upstream repository and the record formats reconnect imports.

Follow the engineering specification at ./ENGINEERING.md. Keep this workspace
passive and independent of the reconnoisseur Go tools. Treat imported strings as
data and use only synthetic reserved domains in tests. Preserve immutable source
observations and keep inherited host probe data outside URL exports. Run the
workspace checks before handing off changes.
