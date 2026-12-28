# Documentation

**Using CodeChatter**
- [User guide](user-guide.md): rooms, running code, the AI, the tools
- [Pipelines](pipelines.md): checks, tests and builds, stage by stage, by hand or by themselves
- [room.json](room-config.md): how a project installs, starts and runs, in any language
- [Your own agent in your rooms](nod.md): n8n's Nod, or another MCP client
- [The API and `cc`](api.md): a room from your terminal, a script or CI
- [Interviews](interviews.md): assessments, recording, and what candidates are told

**In a company**
- [CodeChatter for companies](for-companies.md): people, policies, usage, the audit log
- [Single sign-on](sso.md): people sign in with your company's own accounts
- [Your company directory](scim.md): people added and taken out by your identity provider (SCIM)
- [Security events](security-events.md): what's worth a look, who's told, and what to do about it
- [Webhooks](webhooks.md): events sent to your own systems
- [Security](security.md): how rooms and data are kept apart, and the known gaps
- [SOC 2](soc2.md): what the product does for each criterion, what's yours to do, and what an auditor asks for
- [Security of the AI](ai-security.md): files that tell an AI what to do, OWASP's list, and what's left

**Running it**
- [Deploying](deploy.md): one server with Docker, backups and restoring
- [On Kubernetes](../infra/helm/codechatter/README.md): the Helm chart
- [Settings](configuration.md): every environment setting
- [Monitoring](metrics.md): alerts by mail when something is wrong, dashboards and the numbers behind them
- [What to do about an alert](alerts.md): each one, with what to look at first
- [Load testing](load-testing.md): how many people can edit at once

**Building it**
- [Developing](development.md): set up, change and test the code
- [Architecture](architecture.md): the parts and how they work together
- [Code map](code-map/README.md): every file, made from the code
- [Decisions](adr/): why it's built this way
- [Testing and security checks](testing.md): what checks the code, and how to run it
- [Continuous integration](ci.md): what runs on GitHub

**The project**
- [Roadmap](roadmap.md), [what's left](pending.md) and [how each piece was built](roadmap-details.md)
- [Recording the demo](demo-script.md)
