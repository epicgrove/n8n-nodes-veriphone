# n8n-nodes-veriphone

This is an n8n community node. It lets you check phone numbers with [Veriphone](https://veriphone.io) in your n8n workflows: valid or not, mobile, landline or VoIP, country and carrier, for 243 countries and territories.

[n8n](https://n8n.io/) is a [fair-code licensed](https://docs.n8n.io/sustainable-use-license/) workflow automation platform.

[Installation](#installation) · [Operations](#operations) · [Credentials](#credentials) · [When credits run out](#when-credits-run-out) · [Example workflows](#example-workflows) · [Your data](#your-data) · [Compatibility](#compatibility) · [Resources](#resources)

## Installation

Follow the [installation guide](https://docs.n8n.io/integrations/community-nodes/installation/) in the n8n community nodes documentation. The package is `n8n-nodes-veriphone`.

## Operations

| Resource | Operation | What it returns | Credits |
|---|---|---|---|
| Phone Number | **Verify** | Valid or not, line type, country, original carrier | 1 |
| Phone Number | **Get Current Carrier** | The same, plus the carrier serving the number today and whether it was ported | 10, or 1 when the current carrier cannot be found |
| Account | **Get Credits Left** | What is left of the month and the credits bought | Free |

- **1,000 credits are free every month,** for Verify. Get Current Carrier needs a plan or a credit pack.
- **A number that is not valid is an answer** and costs the same credit. Text that is not a phone number costs nothing.
- **Default Country** (Additional Fields) is for numbers written without a country code: `US`, `GB`, `FR`.
- **Simplify** is on by default and returns the main fields. Switch it off for the [whole answer](https://veriphone.io/docs/v3).
- **In an AI Agent,** the node can be used as a tool.

## Credentials

1. Create a [Veriphone account](https://veriphone.io/signup). It is free and takes no card.
2. Copy your key from the [API page](https://app.veriphone.io/app/api).
3. In n8n, add a **Veriphone API** credential and paste the key in **API Key**.

n8n tests the key by reading your balance, which costs nothing. The key is sent in a header, never in the address.

## When credits run out

- **The node stops at the first refusal** and says what is missing, when your monthly credits come back, and where to buy more. The rest of the items are not sent.
- **Retries do not call again:** Retry On Fail, a loop in the same execution and automatic runs in the next minute get the same message without another call.
- **Bought credits?** Press **Execute** (or **Execute step** in the node): a manual run always asks. Automatic runs follow within a minute.
- **To keep the results you already have,** set **On Error** to continue in the settings of the node. Checked numbers go on; each of the others keeps its `phone` and says why in `error`.
- **To know before you start,** put **Get Credits Left** first and compare `credits_left` with the number of items.

## Example workflows

Both are in [`examples/`](examples). Copy a file's content and paste it on the n8n canvas.

- [`check-a-list.json`](examples/check-a-list.json): checks a list and separates the valid mobile numbers from the rest.
- [`credits-first.json`](examples/credits-first.json): reads the credits left, and checks the list only when they cover it.

## Your data

- The node sends Veriphone the numbers you give it, and nothing else about your workflow.
- Lookups are processed in memory and never written to a database; request addresses stay in server logs for 30 days. See [security and data retention](https://veriphone.io/security).

## Compatibility

Tested with n8n 2.50.20.

## Resources

- [n8n community nodes documentation](https://docs.n8n.io/integrations/#community-nodes)
- [Veriphone API reference](https://veriphone.io/docs/v3)
- [Veriphone and n8n, with a workflow that needs no community node](https://veriphone.io/integrations#n8n)
- Help: support@veriphone.io

## License

[MIT](LICENSE.md)
