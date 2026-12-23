# Publishing and n8n verification

Publishing puts the package on npm, and self-hosted n8n can then install it. Verification is a separate review by n8n, and makes it available in the node panel and on n8n Cloud. Do them in this order.

n8n accepts only versions that a GitHub Actions workflow published with a provenance statement. **Never run `npm publish` on your machine.**

## 1. GitHub repository

1. Create the public repository `FlightByte-dev/n8n-nodes-flightbyte`. The name must match `repository.url` in `package.json`.
2. Push the `main` branch and wait for the CI workflow to pass.

## 2. First release, with a token (done on 2026-12-23)

npm offers trusted publishing only for packages that already exist, so the first version needs a token once.

1. On npmjs.com, signed in as `flightbyte`, create a **granular access token**: read and write, limited to the `@flightbyte` scope, valid for a few days, allowed to publish without a second factor.
2. In the GitHub repository, open **Settings > Secrets and variables > Actions** and save it as `NPM_TOKEN`.
3. Tag the version that is in `package.json` and push the tag:

   ```bash
   git tag 0.1.0
   git push origin 0.1.0
   ```

4. The **Publish** workflow lints, tests, builds and publishes. npm then processes a new package before anyone can install it; until then its page shows `0.0.0-stage`. After that, check that the npm page shows **Provenance** and links to the right commit.

## 3. Switch to trusted publishing (connection added on 2026-12-23)

1. On npmjs.com, open the package's **Settings > Trusted publisher > GitHub Actions** and enter:

   | Field | Value |
   | --- | --- |
   | Organization or user | `FlightByte-dev` |
   | Repository | `n8n-nodes-flightbyte` |
   | Workflow filename | `publish.yml` |
   | Environment | leave empty |
   | Allowed actions | **npm publish**, which the workflow uses. Without it every version waits for approval on npm. |

2. Delete the `NPM_TOKEN` secret on GitHub and the token on npm.
3. Release the next version **within two days**. npm drops a trusted publisher that has not published by then, and it has to be added again.

## Later releases

On an up-to-date `main` with nothing uncommitted:

```bash
npm run release
```

It lints, builds, asks for the new version, writes `CHANGELOG.md`, commits, tags, pushes and creates the GitHub release. The tag starts the Publish workflow. It does not publish from your machine.

Keep the tags without a `v`: the workflow listens for `0.2.0`, not `v0.2.0`.

## 4. Before you submit

- [x] `npx @n8n/scan-community-package @flightbyte/n8n-nodes-flightbyte` passes. Run it again for the version you submit. It reads the published package, so it cannot run earlier.
- [x] The newest version on npm shows provenance.
- [x] A self-hosted n8n installs it from npm: 2.50.18 as it is, 3.7.4 with `N8N_UNVERIFIED_PACKAGES_ENABLED=true`.
- [x] One real flight went through on 2026-12-23, with a real API key and a public HTTPS n8n: *Create*, *Send Test Event*, then a real change. It used one watched flight.
- [x] The README's installation section says that the package is on npm.

Requirements of the [verification guidelines](https://docs.n8n.io/connect/create-nodes/build-your-node/reference/verification-guidelines/), already met in the code:

- [x] MIT license, no runtime dependencies, `n8n-community-node-package` keyword
- [x] n8n's strict lint configuration, unchanged, without warnings
- [x] No environment variables, no file system access
- [x] One service, TypeScript, English texts
- [x] Programmatic trigger, documented operations, credentials and example workflows

## 5. Evidence of an official node

n8n looks at four signs. Not all are required, and each helps.

- [ ] **Email**: the Creator Portal account uses an `@flightbyte.dev` address. The package author and the npm account already do.
- [ ] **npm scope**: published as `@flightbyte/n8n-nodes-flightbyte`.
- [ ] **GitHub organization**: the provenance names `FlightByte-dev`.
- [ ] **Website**: <https://flightbyte.dev/integrations/n8n> links to the npm package.

## 6. Submit

1. Sign in at <https://creators.n8n.io/nodes> with the `@flightbyte.dev` address.
2. Submit `@flightbyte/n8n-nodes-flightbyte` and tick **I am an official representative of this integration**.
3. The review can take up to four weeks. n8n sends updates by email.
4. After approval, change the n8n Cloud row and the "not verified yet" line in the README.
