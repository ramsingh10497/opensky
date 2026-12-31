# OpenSky desktop interaction review

This is a behavioral comparison based on the [Skydive guide](https://help.openai.com/en/articles/20001745-using-skydive-on-mac-and-windows), [launch description](https://openai.com/index/meet-skydive/) and [safety evaluation](https://deploymentsafety.openai.com/gpt-6-1-terra/introducing-skydive). These sources do not establish a private API, proprietary implementation or general-purpose shell access. The evaluation describes graphical terminal use in a research setting.

| Interaction | OpenSky today | Decision |
| --- | --- | --- |
| Voice and text, interruption and guidance | The bar, speech handlers and provider sessions already support these with provider-specific differences. | Keep Stop, takeover and request cancellation. |
| Approval and terminal use | The local terminal accepts structured proposals and checks exact programs before approval. | Keep approval mandatory. Never submit model text to a shell. |
| Speed | Model speed is separate from the existing binary slower mouse setting. | Add a middle speed and pace typing as well as movement. |
| Usage notices | Provider access varies. | Do not estimate account quotas from elapsed time or action counts. |
| Privacy | Sharing depends on the configured provider. | Keep existing sharing controls and stop sharing before terminal review. |

## Action speed plan

Use the existing More screen and segmented preference control. Store only a validated speed name locally. Preserve the old fast default and map the old slower mouse preference to slow. Keep the older spoken toggle as an alias. Model selection and service tier remain independent.

Read one timing profile per action. Use existing motion tokens for the overlay and interpolate a matching number of steps for a shared pointer. Add time between typing units without reducing any platform minimum or changing focus checks. Leave clipboard paste, review expiration, permission defaults, retries and safety waits alone. Test preference migration, invalid values, persistence, timing and takeover during typing with synthetic inputs. Verify the existing desktop tests and design checks.
