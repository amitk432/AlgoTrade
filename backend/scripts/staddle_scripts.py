"""Compatibility entry point for the original straddle script filename."""

if __package__:
    from .straddle_backtest import main
else:
    from straddle_backtest import main

if __name__ == "__main__":
    main()
