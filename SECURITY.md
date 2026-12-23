# Security

On GitHub open **Security → Report a vulnerability** to contact maintainers
privately. Include the revision, installation method, impact and minimal steps
with fictional data. Never attach credentials, pairing links, databases or
private chats. If the button is missing, request a private reporting channel
without posting the vulnerability in an issue.

This is a single-owner system. Keep it on loopback or a trusted private
network. A paired device can approve commands and grant access to files.
Protect the host account, browser profile, model endpoint and backups.

The web server limits which instructions, skills and models load. On Linux,
bubblewrap restricts tool access to files and processes. It does not make
shared files safe to edit, prevent network disclosure or isolate a compromised
server. Disabling isolation grants the server account's access, including
plaintext skill credentials. Terminal pi is not the guarded web assistant.

The prompt-injection guard tracks untrusted sources and checks commands,
asking for approval in risky cases. It can miss instructions in pasted text,
misclassify commands or be fooled by misleading output. Check destinations
and side effects before approving. See [tool isolation](web/README.md#tool-isolation)
and [known gaps](docs/DEV-NOTES.md#known-gaps).
