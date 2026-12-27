# Verifying ArchPilot releases

Choose the release tag explicitly. Run these commands from an empty directory with a current authenticated [GitHub CLI](https://cli.github.com/). Check that each command succeeds before continuing.

```sh
repo=llegomark/archpilot
tag=v1.0.0
gh release verify "$tag" -R "$repo"
gh release download "$tag" -R "$repo"
gh release verify-asset "$tag" SHA256SUMS -R "$repo"
sha256sum --check --strict SHA256SUMS
```

The [GitHub release attestation](https://docs.github.com/en/code-security/concepts/supply-chain-security/immutable-releases) binds the release tag, commit and assets. The manifest covers the portable archive, the source distribution and its PKGBUILD. GitHub's automatically generated source archives have different contents. To verify just one download, use `gh release verify-asset v1.0.0 archpilot-1.0.0-linux-x86_64.tar.gz -R llegomark/archpilot`.

## Maintainer signatures

For a separate check, use the maintainer's SSH signing key. Obtain [release-signers](../packaging/release-signers) from a trusted checkout and independently confirm the Ed25519 fingerprint before trusting the key.

```text
SHA256:b+oatsiXkPi4DZH4ecMHp0DvG4rlKBKNyj+nvtbmy5I
```

From the downloads directory, set `signers` to the absolute path of that file. For example, with a checkout in `~/archpilot`, run the following commands.

```sh
signers="$HOME/archpilot/packaging/release-signers"
cut -d' ' -f2- "$signers" | ssh-keygen -lf -
ssh-keygen -Y verify -f "$signers" -I archpilot -n archpilot-release \
  -s SHA256SUMS.sig < SHA256SUMS
sha256sum --check --strict SHA256SUMS
```

Verify the signed Git tag and [build provenance](https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations/use-artifact-attestations) against the exact commit. This also checks that the build ran in this repository's release workflow on a GitHub-hosted runner.

```sh
git -C "$HOME/archpilot" fetch origin "refs/tags/$tag:refs/tags/$tag"
git -C "$HOME/archpilot" -c gpg.ssh.allowedSignersFile="$signers" verify-tag "$tag"
commit=$(git -C "$HOME/archpilot" rev-parse "$tag^{commit}")
gh attestation verify archpilot-1.0.0-linux-x86_64.tar.gz -R "$repo" \
  --signer-workflow "$repo/.github/workflows/release.yml" \
  --source-ref refs/heads/main --source-digest "$commit" --deny-self-hosted-runners
```

## Publishing

1. Review changes to `package.blood`, `package.lock`, the workflow and the packaging recipe. For a compiler change, match the version, SHA-256 and bundled notices to the [upstream release](https://github.com/anomalyco/blood/releases). Run `blood pkg fetch`, verify that the lockfile is unchanged, then run `make release` and the browser tests from a clean x86-64 Arch checkout.
2. Select the successful **Verify and build** run for the intended commit on `main`. Confirm the version in `package.blood` matches the proposed tag. Download the artifact into a fresh directory with `gh run download RUN_ID -n release -D DIRECTORY`. Check its contents and verify the provenance of each file as above using the reviewed commit. Run `sha256sum --check --strict SHA256SUMS`, compare the source and PKGBUILD against the local build, and smoke-test the extracted portable executable on Arch.
3. From the checkout, create a signed annotated tag with `git tag -s "$tag" "$commit" -m "ArchPilot $tag"`. Verify it locally, push only the named tag and confirm GitHub marks its signature as verified. In the artifact directory, sign the checksum manifest with `ssh-keygen -Y sign -f "$(git config --path user.signingkey)" -n archpilot-release SHA256SUMS`. Verify the detached signature before uploading. Keep the signing key off the runner.
4. Use `gh release create "$tag" -R "$repo" --verify-tag --draft` with release notes and exactly the three files in the manifest, `SHA256SUMS` and `SHA256SUMS.sig`. Compare the uploaded assets and SHA-256 digests with the verified local files. Check the tag target and confirm release immutability is enabled.
5. Publish the reviewed draft. Verify the public release and re-downloaded files using the steps above. If an asset needs correction after publication, issue a new version.
