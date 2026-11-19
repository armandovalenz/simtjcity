# Self-hosted fonts

WOFF2 files served from our own origin (CSP `font-src 'self'`). No Google Fonts requests. Not subset.
Both families are licensed under the SIL Open Font License 1.1; the license texts ship alongside.

| File                                                                | Family        | Source                                                                                                                            | Version |
| ------------------------------------------------------------------- | ------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------- |
| `Inter-Regular.woff2`, `Inter-Medium.woff2`, `Inter-SemiBold.woff2` | Inter         | https://github.com/rsms/inter/releases/download/v4.1/Inter-4.1.zip (`web/`)                                                       | 4.1     |
| `SpaceGrotesk-Variable.woff2` (wght 300-700)                        | Space Grotesk | https://github.com/floriankarsten/space-grotesk/releases/download/2.0.0/SpaceGrotesk-2.0.0.zip (`woff2/SpaceGrotesk[wght].woff2`) | 2.0.0   |

SHA-256:

```
e06f6b1bc553aaea4e4668023ed0ab0a147129c3107f511bc7d03d361b0ae085  Inter-Regular.woff2
0ff3e94614e1493eb556314fd247ae6c4a85a7783b4cc86be539940cf83f2a48  Inter-Medium.woff2
5cb7103e4e605989afebc03d989c79201e54b21b5183db33981f70db9178a301  Inter-SemiBold.woff2
8e085aa438094f11487a836652edd5c054fa6a96f63fc7c282105ee3a4b08c07  SpaceGrotesk-Variable.woff2
```

Licenses: `Inter-OFL.txt`, `SpaceGrotesk-OFL.txt`.

Light theme note: the design screens use Google Sans / Roboto. Google Sans is proprietary and is not self-hosted. Body and headings use Inter (OFL). `Space Grotesk` stays shipped and declared but is no longer the headline family.
