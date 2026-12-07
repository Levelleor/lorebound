# Lorebound on Linux x86-64

Extract the archive in a directory where you keep your apps. Open a terminal in the extracted directory and run:

```sh
./lorebound
```

Open the URL printed in the terminal, normally `http://127.0.0.1:8080`, in your browser. Use **Start blank adventure** to begin. Choose **Use Simulation · No AI** in **Model settings** to try generation without setting up a model. Write a passage, generate a continuation, then choose **Accept turn** to save it.

Press Ctrl+C in the terminal to stop Lorebound. Start it again to reopen your saved adventures. The library lives in `$XDG_DATA_HOME/Lorebound` or `~/.local/share/Lorebound`. Use `./lorebound -data-dir /path/to/library` to choose a different library or `./lorebound -port 8081` if the default port is occupied.

Run `./lorebound --version` to print the version. The archive contains the source commit in `SOURCE-COMMIT.txt`, the project license in `LICENSE`, and the bundled font notices in `fonts/`.
