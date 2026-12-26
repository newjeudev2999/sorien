// Browsers slow a page's own timers right down once its tab is hidden. A worker's are left alone, so this keeps orders on time.
setInterval(() => postMessage(0), 4000)
