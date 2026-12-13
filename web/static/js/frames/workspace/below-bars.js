// Where the workspace's bars end, below the top of `ground`: the title bar in either style, or the portrait bar.
export function belowBars(ground) {
  const bars = [...ground.querySelectorAll(':scope > header')].map((bar) => bar.getBoundingClientRect()).filter(({ height }) => height);
  return bars.length ? Math.round(Math.max(...bars.map(({ bottom }) => bottom)) - ground.getBoundingClientRect().top) : 0;
}
