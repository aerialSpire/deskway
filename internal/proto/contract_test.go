package proto_test

// Contract test: the Go signaling types against proto/messages.json, both ways.

import (
	"encoding/json"
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"reflect"
	"sort"
	"strconv"
	"strings"
	"testing"

	"deskway/internal/proto"
)

type field struct {
	Type     string `json:"type"`
	Optional *bool  `json:"optional"`
}

type message struct {
	Type   string           `json:"type"`
	Status string           `json:"status"`
	Fields map[string]field `json:"fields"`
}

type definition struct {
	Types map[string]struct {
		Fields        map[string]field              `json:"fields"`
		Discriminator string                        `json:"discriminator"`
		Variants      map[string][]map[string]field `json:"variants"`
	} `json:"types"`
	Channels map[string]struct {
		Discriminator string    `json:"discriminator"`
		Messages      []message `json:"messages"`
	} `json:"channels"`
}

func load(t *testing.T) definition {
	t.Helper()
	b, err := os.ReadFile("../../proto/messages.json")
	if err != nil {
		t.Fatal(err)
	}
	var d definition
	if err := json.Unmarshal(b, &d); err != nil {
		t.Fatal(err)
	}
	return d
}

// jsonFields returns the wire names of a struct's fields and whether each is omitempty.
func jsonFields(v any) map[string]bool {
	out := map[string]bool{}
	rt := reflect.TypeOf(v)
	for i := 0; i < rt.NumField(); i++ {
		if f := rt.Field(i); f.Anonymous && f.Tag.Get("json") == "" {
			for name, optional := range jsonFields(reflect.Zero(f.Type).Interface()) {
				out[name] = optional
			}
			continue
		}
		tag := rt.Field(i).Tag.Get("json")
		name, opts, _ := strings.Cut(tag, ",")
		if name == "" || name == "-" {
			continue
		}
		out[name] = strings.Contains(opts, "omitempty")
	}
	return out
}

func keys[V any](m map[string]V) []string {
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

// typeConstants reads every Type* constant from proto.go, so a constant cannot be added
// without the definition knowing it.
func typeConstants(t *testing.T) map[string]string {
	t.Helper()
	f, err := parser.ParseFile(token.NewFileSet(), "proto.go", nil, 0)
	if err != nil {
		t.Fatal(err)
	}
	out := map[string]string{}
	for _, d := range f.Decls {
		g, ok := d.(*ast.GenDecl)
		if !ok || g.Tok != token.CONST {
			continue
		}
		for _, s := range g.Specs {
			vs := s.(*ast.ValueSpec)
			for i, n := range vs.Names {
				if !strings.HasPrefix(n.Name, "Type") || i >= len(vs.Values) {
					continue
				}
				lit, ok := vs.Values[i].(*ast.BasicLit)
				if !ok {
					continue
				}
				v, _ := strconv.Unquote(lit.Value)
				out[v] = n.Name
			}
		}
	}
	return out
}

func TestTerminalGroupVariantsMatchDefinition(t *testing.T) {
	d := load(t)
	op := d.Types["TerminalGroupOp"]
	variants := map[string][]any{
		"create": {proto.GroupCreate{}}, "update": {proto.GroupUpdate{}},
		"delete": {proto.GroupDelete{}}, "unassign": {proto.GroupUnassign{}},
		"assign": {proto.GroupAssignTerminal{}, proto.GroupAssignWorkspace{}},
	}
	if !reflect.DeepEqual(keys(variants), keys(op.Variants)) {
		t.Fatalf("Go variants differ from %v", keys(op.Variants))
	}
	for kind, shapes := range variants {
		if len(shapes) != len(op.Variants[kind]) {
			t.Fatalf("%s: wrong number of shapes", kind)
		}
		for i, shape := range shapes {
			want := map[string]bool{op.Discriminator: false}
			for name, field := range op.Variants[kind][i] {
				want[name] = *field.Optional
			}
			if got := jsonFields(shape); !reflect.DeepEqual(got, want) {
				t.Errorf("%s: got %v, want %v", kind, got, want)
			}
		}
	}
	request := jsonFields(proto.TerminalGroupRequest[proto.GroupCreate]{})
	for _, channel := range []string{"control", "terminal-pane"} {
		ch := d.Channels[channel]
		for _, message := range ch.Messages {
			if message.Type != "terminal-group" {
				continue
			}
			want := map[string]bool{ch.Discriminator: false}
			for name, field := range message.Fields {
				want[name] = *field.Optional
			}
			if !reflect.DeepEqual(request, want) || message.Fields["op"].Type != "TerminalGroupOp" {
				t.Errorf("%s: wrong terminal-group request shape", channel)
			}
		}
	}
}

func TestSignalingTypesMatchDefinition(t *testing.T) {
	d := load(t)
	defined := map[string]bool{}
	fields := map[string]bool{}
	for _, name := range []string{"signaling.browser", "signaling.host"} {
		ch, ok := d.Channels[name]
		if !ok {
			t.Fatalf("no channel %s", name)
		}
		if ch.Discriminator != "type" {
			t.Errorf("%s: discriminator %q, Msg uses \"type\"", name, ch.Discriminator)
		}
		for _, m := range ch.Messages {
			defined[m.Type] = true
			for f, def := range m.Fields {
				fields[f] = true
				if def.Optional == nil {
					t.Errorf("%s %s.%s: optional not set", name, m.Type, f)
				}
			}
		}
	}
	consts := typeConstants(t)
	for ty := range defined {
		if consts[ty] == "" {
			t.Errorf("message %q is defined but has no Type constant", ty)
		}
	}
	for ty, c := range consts {
		if !defined[ty] {
			t.Errorf("%s = %q is not in messages.json", c, ty)
		}
	}
	msg := jsonFields(proto.Msg{})
	delete(msg, "type")
	for f := range fields {
		if _, ok := msg[f]; !ok {
			t.Errorf("field %q is defined but proto.Msg has no such field", f)
		}
	}
	for _, f := range keys(msg) {
		if !fields[f] {
			t.Errorf("proto.Msg field %q is in no signaling message", f)
		}
		if !msg[f] {
			t.Errorf("proto.Msg field %q must be omitempty: not every message carries it", f)
		}
	}
}

func TestSharedTypesMatchDefinition(t *testing.T) {
	d := load(t)
	for name, v := range map[string]any{
		"Device":     proto.Device{},
		"Machine":    proto.Machine{},
		"Usage":      proto.Usage{},
		"DiskUsage":  proto.DiskUsage{},
		"Vitals":     proto.Vitals{},
		"Holder":     proto.Holder{},
		"Controller": proto.Controller{},
		"Approval":   proto.Approval{},
		"ICEServer":  proto.ICEServer{},
		"View":       proto.View{},
		"AiView":     proto.AiView{},

		"TerminalStatus": proto.TerminalStatus{},
	} {
		def, ok := d.Types[name]
		if !ok {
			t.Errorf("no type %s in messages.json", name)
			continue
		}
		have := jsonFields(v)
		if got, want := keys(have), keys(def.Fields); !reflect.DeepEqual(got, want) {
			t.Errorf("%s fields: Go %v, definition %v", name, got, want)
			continue
		}
		for f, fd := range def.Fields {
			// Required booleans and numbers may be zero, so they must not be omitted.
			if !*fd.Optional && have[f] {
				t.Errorf("%s.%s is required but omitempty", name, f)
			}
		}
	}
}

func TestVersionMatchesDefinition(t *testing.T) {
	raw, err := os.ReadFile("../../proto/version.json")
	if err != nil {
		t.Fatal(err)
	}
	var d map[string]int
	if err := json.Unmarshal(raw, &d); err != nil {
		t.Fatal(err)
	}
	if d["protocol_version"] != proto.Version {
		t.Errorf("definition %v, Go %d/%d", d, proto.Version, proto.MinVersion)
	}
	if proto.MinVersion != proto.Version {
		t.Errorf("admission allows protocol %d as well as %d", proto.MinVersion, proto.Version)
	}
}
