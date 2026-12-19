# Spin the Wheel

[Spin a wheel](https://majkey25.github.io/wheel/) or open [index.html](index.html) directly. Add at least two choices, paste a list separated by commas or newlines, or use **Quick numbers** to create a range.

## What decides the winner?

Each entry gets one slice. The script picks an index with `Math.random()` before the wheel moves. The animation brings that slice to the pointer. Reduced motion shows the result immediately.

```mermaid
flowchart TD
    A["Snapshot the choices"] --> B["Draw one index"]
    B --> C{"Reduced motion?"}
    C -->|Yes| E{"Same choice list?"}
    C -->|No| D["Rotate to the selected slice"]
    D --> E
    E -->|Yes| F["Announce the selected entry"]
    E -->|No| G["Discard the old result"]
```

## Keep a list

The wheel accepts up to 100 choices with up to 60 characters per choice. It saves choices in browser storage when available. Export a copy before switching browsers. Import the exported list to restore entries that contain commas.

With Playwright and Chromium available, run `node --test tests/wheel.test.cjs`. The [tests](tests/wheel.test.cjs) cover interrupted spins, list replacement and keyboard access.

[Privacy and terms](legal.html)

## Contributing

Anyone can contribute. See [Contributing](CONTRIBUTING.md) for the fork-and-PR process and how to check your change.

## License

Original project code and documentation are available under the [MIT License](LICENSE). Third-party materials retain their own licenses.
