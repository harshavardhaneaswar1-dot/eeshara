package main

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log"
	"math/big"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

type TrackRef struct {
	Source   string `json:"source"`
	SourceID string `json:"sourceId"`
	Title    string `json:"title"`
	Artist   string `json:"artist"`
	Album    string `json:"album,omitempty"`
	Artwork  string `json:"artwork,omitempty"`
	Duration int    `json:"duration"`
}

type Participant struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Host bool   `json:"host"`
}

type Playback struct {
	Track    *TrackRef `json:"track"`
	Playing  bool      `json:"playing"`
	Position float64   `json:"position"`
	Updated  int64     `json:"updatedAt"`
}

type RoomState struct {
	Code         string        `json:"code"`
	HostID       string        `json:"hostId"`
	Participants []Participant `json:"participants"`
	Queue        []TrackRef    `json:"queue"`
	Playback     Playback      `json:"playback"`
	Sequence     uint64        `json:"sequence"`
}

type ClientMessage struct {
	Type        string    `json:"type"`
	RoomCode    string    `json:"roomCode,omitempty"`
	DisplayName string    `json:"displayName,omitempty"`
	Participant string    `json:"participantId,omitempty"`
	Track       *TrackRef `json:"track,omitempty"`
	Position    float64   `json:"position,omitempty"`
}

type Envelope struct {
	Type  string      `json:"type"`
	State *RoomState `json:"state,omitempty"`
	Error string      `json:"error,omitempty"`
	Actor string      `json:"actor,omitempty"`
	Track *TrackRef   `json:"track,omitempty"`
	At    int64       `json:"at,omitempty"`
	Seq   uint64      `json:"seq,omitempty"`
}

type peer struct {
	conn *websocket.Conn
	send chan Envelope
	id   string
	room string
}

type room struct {
	state RoomState
	peers map[string]*peer
}

type server struct {
	mu    sync.Mutex
	rooms map[string]*room
}

var upgrader = websocket.Upgrader{
	ReadBufferSize:  4096,
	WriteBufferSize: 4096,
	CheckOrigin: func(r *http.Request) bool {
		// Production deployments should replace this with an explicit app origin allowlist.
		return true
	},
}

func newServer() *server { return &server{rooms: make(map[string]*room)} }

func randomID() string {
	var b [12]byte
	if _, err := rand.Read(b[:]); err != nil { return hex.EncodeToString([]byte(time.Now().String())) }
	return hex.EncodeToString(b[:])
}

func roomCode() string {
	const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
	out := make([]byte, 6)
	for i := range out {
		n, _ := rand.Int(rand.Reader, big.NewInt(int64(len(alphabet))))
		out[i] = alphabet[n.Int64()]
	}
	return string(out)
}

func validTrack(t *TrackRef) bool {
	return t != nil && (t.Source == "jiosaavn" || t.Source == "youtube") &&
		strings.TrimSpace(t.SourceID) != "" && strings.TrimSpace(t.Title) != ""
}

func (s *server) snapshot(r *room) *RoomState {
	copyState := r.state
	copyState.Participants = make([]Participant, 0, len(r.state.Participants))
	for _, p := range r.state.Participants { copyState.Participants = append(copyState.Participants, p) }
	copyState.Queue = append([]TrackRef(nil), r.state.Queue...)
	return &copyState
}

func (s *server) broadcast(r *room, message Envelope) {
	for _, p := range r.peers {
		select {
		case p.send <- message:
		default:
			// A slow client is disconnected rather than blocking the whole room.
			_ = p.conn.Close()
		}
	}
}

func (s *server) serveWS(w http.ResponseWriter, req *http.Request) {
	conn, err := upgrader.Upgrade(w, req, nil)
	if err != nil { return }
	p := &peer{conn: conn, send: make(chan Envelope, 32), id: randomID()}
	go p.writePump()
	defer func() {
		s.leave(p)
		close(p.send)
		_ = conn.Close()
	}()

	for {
		var msg ClientMessage
		if err := conn.ReadJSON(&msg); err != nil { return }
		if err := s.handle(p, msg); err != nil {
			select { case p.send <- Envelope{Type: "ERROR", Error: err.Error()}: default: return }
		}
	}
}

func (p *peer) writePump() {
	for message := range p.send {
		_ = p.conn.SetWriteDeadline(time.Now().Add(8 * time.Second))
		if err := p.conn.WriteJSON(message); err != nil { return }
	}
}

func (s *server) handle(p *peer, msg ClientMessage) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	switch msg.Type {
	case "CREATE_ROOM":
		if p.room != "" { return errors.New("already joined a room") }
		code := roomCode()
		for s.rooms[code] != nil { code = roomCode() }
		name := cleanName(msg.DisplayName)
		r := &room{peers: map[string]*peer{p.id: p}}
		r.state = RoomState{Code: code, HostID: p.id,
			Participants: []Participant{{ID: p.id, Name: name, Host: true}},
			Queue: []TrackRef{}, Playback: Playback{Updated: time.Now().UnixMilli()}}
		s.rooms[code], p.room = r, code
		p.send <- Envelope{Type: "ROOM_CREATED", State: s.snapshot(r), Actor: p.id}
		return nil

	case "JOIN_ROOM":
		if p.room != "" { return errors.New("already joined a room") }
		code := strings.ToUpper(strings.TrimSpace(msg.RoomCode))
		r := s.rooms[code]
		if r == nil { return errors.New("room not found") }
		r.peers[p.id] = p
		r.state.Participants = append(r.state.Participants, Participant{ID: p.id, Name: cleanName(msg.DisplayName)})
		r.state.Sequence++
		p.room = code
		s.broadcast(r, Envelope{Type: "ROOM_STATE", State: s.snapshot(r), Actor: p.id, Seq: r.state.Sequence})
		return nil

	default:
		r := s.rooms[p.room]
		if r == nil { return errors.New("join or create a room first") }
		switch msg.Type {
		case "PLAY":
			if p.id != r.state.HostID { return errors.New("only the host can control playback") }
			if !validTrack(msg.Track) { return errors.New("track must include a supported source, sourceId and title") }
			r.state.Playback = Playback{Track: msg.Track, Playing: true, Position: 0, Updated: time.Now().UnixMilli()}
		case "PAUSE":
			if p.id != r.state.HostID { return errors.New("only the host can control playback") }
			r.state.Playback.Position = msg.Position
			r.state.Playback.Playing = false
			r.state.Playback.Updated = time.Now().UnixMilli()
		case "SEEK":
			if p.id != r.state.HostID { return errors.New("only the host can control playback") }
			r.state.Playback.Position = max(0, msg.Position)
			r.state.Playback.Updated = time.Now().UnixMilli()
		case "QUEUE_ADD":
			if !validTrack(msg.Track) { return errors.New("track must include a supported source, sourceId and title") }
			r.state.Queue = append(r.state.Queue, *msg.Track)
		default:
			return errors.New("unknown message type")
		}
		r.state.Sequence++
		s.broadcast(r, Envelope{Type: msg.Type, State: s.snapshot(r), Actor: p.id, Track: msg.Track,
			At: r.state.Playback.Updated, Seq: r.state.Sequence})
		return nil
	}
}

func cleanName(name string) string {
	name = strings.TrimSpace(name)
	if name == "" { return "Listener" }
	if len(name) > 32 { return name[:32] }
	return name
}

func (s *server) leave(p *peer) {
	s.mu.Lock()
	defer s.mu.Unlock()
	r := s.rooms[p.room]
	if r == nil { return }
	delete(r.peers, p.id)
	participants := r.state.Participants[:0]
	for _, participant := range r.state.Participants {
		if participant.ID != p.id { participants = append(participants, participant) }
	}
	r.state.Participants = participants
	if len(r.peers) == 0 {
		delete(s.rooms, p.room)
		return
	}
	if r.state.HostID == p.id {
		// Host handoff is intentionally not implicit in this first MVP.
		r.state.HostID = ""
		for i := range r.state.Participants { r.state.Participants[i].Host = false }
	}
	r.state.Sequence++
	s.broadcast(r, Envelope{Type: "ROOM_STATE", State: s.snapshot(r), Actor: p.id, Seq: r.state.Sequence})
}

func main() {
	s := newServer()
	mux := http.NewServeMux()
	mux.HandleFunc("/health", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]string{"status": "ok", "service": "eeshara-jam"})
	})
	mux.HandleFunc("/ws", s.serveWS)
	port := os.Getenv("PORT")
	if port == "" { port = "8080" }
	log.Printf("Eeshara Jam server listening on :%s", port)
	log.Fatal(http.ListenAndServe(":"+port, mux))
}
