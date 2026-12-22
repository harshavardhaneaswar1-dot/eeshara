package main

import "testing"

func TestValidTrackRequiresSupportedSourceAndStableID(t *testing.T) {
	cases := []struct {
		name string
		track *TrackRef
		want bool
	}{
		{"valid JioSaavn", &TrackRef{Source: "jiosaavn", SourceID: "123", Title: "Song"}, true},
		{"valid YouTube", &TrackRef{Source: "youtube", SourceID: "abc123", Title: "Song"}, true},
		{"missing source ID", &TrackRef{Source: "youtube", Title: "Song"}, false},
		{"unsupported source", &TrackRef{Source: "spotify", SourceID: "123", Title: "Song"}, false},
		{"missing title", &TrackRef{Source: "jiosaavn", SourceID: "123"}, false},
		{"nil", nil, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := validTrack(tc.track); got != tc.want {
				t.Fatalf("validTrack() = %v, want %v", got, tc.want)
			}
		})
	}
}

func TestCleanName(t *testing.T) {
	if got := cleanName("  Harsha  "); got != "Harsha" {
		t.Fatalf("cleanName() = %q, want %q", got, "Harsha")
	}
	if got := cleanName("   "); got != "Listener" {
		t.Fatalf("blank cleanName() = %q, want Listener", got)
	}
	if got := len(cleanName("abcdefghijklmnopqrstuvwxyz0123456789")); got != 32 {
		t.Fatalf("cleanName() length = %d, want 32", got)
	}
}

func TestSnapshotCopiesMutableSlices(t *testing.T) {
	s := newServer()
	r := &room{state: RoomState{
		Code: "ABC234",
		Participants: []Participant{{ID: "p1", Name: "Host", Host: true}},
		Queue: []TrackRef{{Source: "youtube", SourceID: "v1", Title: "Song"}},
	}}
	snapshot := s.snapshot(r)
	snapshot.Participants[0].Name = "Changed"
	snapshot.Queue[0].Title = "Changed"
	if r.state.Participants[0].Name != "Host" || r.state.Queue[0].Title != "Song" {
		t.Fatal("snapshot mutation changed the original room state")
	}
}
