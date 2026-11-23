export function subscribe(symbol: string, onPrice: (price: number) => void) {
  const scheme = location.protocol === "https:" ? "wss" : "ws";
  const socket = new WebSocket(
    scheme + "://" + location.host + "/api/ws/" + encodeURIComponent(symbol),
  );
  socket.onmessage = (event) => onPrice(Number(JSON.parse(event.data).price));
  return () => socket.close();
}
