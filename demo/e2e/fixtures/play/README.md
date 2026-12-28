# Play test bundles

Each folder replaces some files of the committed sample bundle
(`web/public/play/sample-0aa26a806c3f/`) for one scenario. `support/play-fixtures.ts`
(`usePlayFixture`) serves a folder's files with `page.route`; every other file falls through to
the sample bundle the e2e stack serves, and the committed `web/public/play/index.json` is never
changed. `web/src/infrastructure/play/bundle.test.ts` checks every file here against
`contracts/play-bundle.schema.json`, and that each manifest's cells name days of the sample's
`days.json` and only options of its own board.

| Folder                    | Files                         | Derived from the sample bundle by                                                                                                                                                                                                                       |
| ------------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `no-d3/`                  | `manifest.json`               | removing decision `d3` from `board.decisions`, keeping the cells with `d3 = no` and dropping `d3` from their `options`                                                                                                                                  |
| `with-d5/`                | `manifest.json`               | adding decision `d5` (`label_key` `board.d5`, options `today` 1.0 and `more` 1.5, goal `inventory_level`); each sample cell appears twice, with `d5 = today` and `d5 = more`, both naming the cell's own day                                            |
| `who-pays-separable/`     | `who-pays.json`               | copying the sample's `who-pays.json`                                                                                                                                                                                                                    |
| `who-pays-not-separable/` | `who-pays.json`               | writing `{"not_separable": true}` for every day of the sample's `who-pays.json`                                                                                                                                                                         |
| `scenario-2/`             | `index.json`, `manifest.json` | a second bundle `sample-0aa26a806c3f-scenario-2` (`scenario: 2`, `pairs_with` the sample, and the sample paired back), made the index's default; its manifest is the sample's with that `bundle_id` and `scenario: 2`. Its other files are the sample's |

Regenerate a folder from the sample by the rule in its row when the sample bundle changes.
