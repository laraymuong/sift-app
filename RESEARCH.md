# Design notes · Sift 1.3

## Motion

A small change in timing made the overview easier to read. The previous counters began while the launch screen was still visible. Sift now mounts the overview after the logo exits. The intro can be skipped with a key or a click.

| Interaction | Timing | Design choice |
| --- | --- | --- |
| Launch | 1,280 ms | A centered 116 px mark assembles in three layers. The final layer settles at 940 ms. |
| Page change | 280 ms | Fade in immediately. Controls remain available. |
| Overview | 1,350 ms | One animation clock drives the gauge, sizes, percentages and drive bars. |
| Results and Vault | 1,050 ms | Counters start when their panel has data. |
| Reduced motion | Immediate | Skip the logo and show final values. |

The easing follows [Microsoft Fluent motion guidance](https://fluent2.microsoft.design/motion/). The scale of the chart transitions draws on [Chart.js animation defaults](https://www.chartjs.org/docs/latest/configuration/animations.html). [Android’s splash screen guidance](https://developer.android.com/develop/ui/views/launch/splash-screen) informed the brief logo assembly. The timings above are choices for Sift.

## First use

Windows desktop apps can use existing file access without a universal OS permission prompt. See [Microsoft’s explanation](https://support.microsoft.com/en-us/windows/privacy/windows-file-system-access-and-privacy). Sift asks inside the app before requesting the drive list on a new profile. It does not request administrator rights. The user explicitly starts every scan.

The first-run flow separates drive discovery from scan selection. It ranks eligible non-system NTFS drives by internal storage first, then available space. A scan-only profile is available on single-drive systems. The recommendation is a starting choice that the user can change.

## Storage boundaries

The native layer rejects scan roots on the reserved drive. It also checks the volume identity before archiving and validates saved volume identifiers when restoring files. Existing Vault records provide the location during an upgrade. Changing the drive is blocked while files are stored or a transfer or scan is active.

## Language and providers

The language switch updates labels, formatting, history views, file explanations, CSV headers and the requested AI response language. The provider picker shows only configured entries. Adding a new provider does not give it access to scans. AI works per file and sends the reviewed payload only after confirmation.
