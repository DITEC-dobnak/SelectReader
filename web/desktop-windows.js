// One connection per Reader origin, not one per window (Edge limits HTTP connections).
const lifetime = new EventSource('/api/reader/windows');
self.onconnect = () => {};
