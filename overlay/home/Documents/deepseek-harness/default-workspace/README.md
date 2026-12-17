# DeepSeek Harness — browser preview

You are using the real DeepSeek Harness web interface running entirely inside your browser.

- The whole harness (host + plugins) runs in a Web Worker on this page.
- Files live in an in-memory VFS for as long as this page is open.
- Model requests go straight from your browser to DeepSeek using the API key you add in
  **Settings → Models**. Nothing is sent anywhere else.

Try asking the agent to write a small script in `/workspace`, then run it from the terminal.
