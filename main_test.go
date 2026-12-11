package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
)

func newTestHub(t *testing.T) *hub {
	t.Helper()
	return newHub(t.TempDir())
}

func TestUpdateMetadata_CreatesAndUpdates(t *testing.T) {
	h := newTestHub(t)
	projectID := "testproj"

	// First update (create) — baseVersion 0
	meta := json.RawMessage(`{"familyName":"Test Font","designer":"Puria"}`)
	resp, err := h.updateMetadata(projectID, updateMetadataRequest{
		ClientID:    "client-1",
		BaseVersion: int64Ptr(0),
		Metadata:    meta,
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if resp.Entity != "metadata" {
		t.Errorf("expected entity 'metadata', got %q", resp.Entity)
	}
	if resp.Version != 1 {
		t.Errorf("expected version 1, got %d", resp.Version)
	}

	// Second update — baseVersion must match
	meta2 := json.RawMessage(`{"familyName":"Updated","designer":"Puria"}`)
	resp2, err := h.updateMetadata(projectID, updateMetadataRequest{
		ClientID:    "client-1",
		BaseVersion: int64Ptr(1),
		Metadata:    meta2,
	})
	if err != nil {
		t.Fatalf("unexpected error on second update: %v", err)
	}
	if resp2.Version != 2 {
		t.Errorf("expected version 2, got %d", resp2.Version)
	}

	// Verify persistence by loading from disk
	doc, exists, err := h.getProject(projectID)
	if err != nil {
		t.Fatalf("getProject failed: %v", err)
	}
	if !exists {
		t.Fatal("project should exist after metadata updates")
	}
	var stored map[string]any
	if err := json.Unmarshal(doc.Metadata, &stored); err != nil {
		t.Fatalf("stored metadata is not valid JSON: %v", err)
	}
	if stored["familyName"] != "Updated" {
		t.Errorf("expected familyName 'Updated', got %v", stored["familyName"])
	}
}

func TestUpdateMetadata_VersionConflict(t *testing.T) {
	h := newTestHub(t)
	projectID := "testproj"

	meta := json.RawMessage(`{"familyName":"Test"}`)
	_, err := h.updateMetadata(projectID, updateMetadataRequest{
		ClientID:    "client-1",
		BaseVersion: int64Ptr(0),
		Metadata:    meta,
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	// Try with stale baseVersion
	_, err = h.updateMetadata(projectID, updateMetadataRequest{
		ClientID:    "client-2",
		BaseVersion: int64Ptr(0),
		Metadata:    meta,
	})
	if err == nil {
		t.Fatal("expected conflict error, got nil")
	}
	var conflictErr *entityConflictError
	if !errors.As(err, &conflictErr) {
		t.Errorf("expected conflict error, got: %v", err)
	}
}

func TestUpdateMetadata_MissingBaseVersion(t *testing.T) {
	h := newTestHub(t)
	meta := json.RawMessage(`{"familyName":"Test"}`)
	_, err := h.updateMetadata("testproj", updateMetadataRequest{
		ClientID: "client-1",
		Metadata: meta,
	})
	if err == nil {
		t.Fatal("expected error for missing baseVersion")
	}
	if !strings.Contains(err.Error(), "missing baseVersion") {
		t.Errorf("expected 'missing baseVersion' error, got: %v", err)
	}
}

func TestUpdateFont_Upsert(t *testing.T) {
	h := newTestHub(t)
	projectID := "testproj"

	font := json.RawMessage(`{"id":"font-1","name":"Regular","syntaxId":"s1","metricsId":"m1","metadataId":"d1","outputName":"Test-Regular.otf","enabled":true}`)
	resp, err := h.updateFont(projectID, updateFontRequest{
		ClientID:    "client-1",
		BaseVersion: int64Ptr(0),
		Font:        font,
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if resp.Entity != "font" {
		t.Errorf("expected entity 'font', got %q", resp.Entity)
	}
	if resp.EntityID != "font-1" {
		t.Errorf("expected entityID 'font-1', got %q", resp.EntityID)
	}
	if resp.Version != 1 {
		t.Errorf("expected version 1, got %d", resp.Version)
	}

	// Update existing font
	font2 := json.RawMessage(`{"id":"font-1","name":"Bold","syntaxId":"s1","metricsId":"m1","metadataId":"d1","outputName":"Test-Bold.otf","enabled":true}`)
	resp2, err := h.updateFont(projectID, updateFontRequest{
		ClientID:    "client-1",
		BaseVersion: int64Ptr(1),
		Font:        font2,
	})
	if err != nil {
		t.Fatalf("unexpected error on update: %v", err)
	}
	if resp2.Version != 2 {
		t.Errorf("expected version 2, got %d", resp2.Version)
	}

	// Verify stored (fonts serialized as array in project document)
	doc, exists, err := h.getProject(projectID)
	if err != nil {
		t.Fatalf("getProject failed: %v", err)
	}
	if !exists {
		t.Fatal("project should exist")
	}
	var stored []map[string]any
	if err := json.Unmarshal(doc.Fonts, &stored); err != nil {
		t.Fatalf("stored fonts not valid JSON array: %v", err)
	}
	var found bool
	for _, f := range stored {
		if f["id"] == "font-1" {
			if f["name"] != "Bold" {
				t.Errorf("expected name 'Bold', got %v", f["name"])
			}
			found = true
			break
		}
	}
	if !found {
		t.Fatal("font-1 not found in stored fonts")
	}
}

func TestDeleteFont(t *testing.T) {
	h := newTestHub(t)
	projectID := "testproj"

	// Create a font first
	font := json.RawMessage(`{"id":"font-del","name":"Regular","syntaxId":"s1","metricsId":"m1","metadataId":"d1","outputName":"Test.otf","enabled":true}`)
	_, err := h.updateFont(projectID, updateFontRequest{
		ClientID:    "client-1",
		BaseVersion: int64Ptr(0),
		Font:        font,
	})
	if err != nil {
		t.Fatalf("unexpected error creating font: %v", err)
	}

	// Delete it
	resp, err := h.deleteFont(projectID, deleteFontRequest{
		ClientID:    "client-1",
		BaseVersion: int64Ptr(1),
		ID:          "font-del",
	})
	if err != nil {
		t.Fatalf("unexpected error deleting font: %v", err)
	}
	if !resp.Deleted {
		t.Error("expected Deleted=true")
	}

	// Verify gone
	doc, exists, err := newHub(h.dataDir).getProject(projectID)
	if err != nil || !exists {
		t.Fatalf("load persisted project: exists=%t, err=%v", exists, err)
	}
	var stored []json.RawMessage
	if err := json.Unmarshal(doc.Fonts, &stored); err != nil {
		t.Fatalf("decode persisted fonts: %v", err)
	}
	if len(stored) != 0 {
		t.Errorf("font-del should be deleted, got %s", doc.Fonts)
	}
}

func TestDeleteFont_NotFound(t *testing.T) {
	h := newTestHub(t)
	_, err := h.deleteFont("testproj", deleteFontRequest{
		ClientID:    "client-1",
		BaseVersion: int64Ptr(0),
		ID:          "nonexistent",
	})
	if err == nil {
		t.Fatal("expected error for nonexistent font")
	}
	if !strings.Contains(err.Error(), "not found") {
		t.Errorf("expected 'not found' error, got: %v", err)
	}
}

func TestHandleMetadata_Put(t *testing.T) {
	h := newTestHub(t)
	s := &server{hub: h}

	body := strings.NewReader(`{"clientId":"c1","baseVersion":0,"metadata":{"familyName":"Via API"}}`)
	req := httptest.NewRequest(http.MethodPut, "/api/metadata?project=testproj", body)
	rec := httptest.NewRecorder()

	s.routes().ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Errorf("expected 200, got %d: %s", rec.Code, rec.Body.String())
	}

	var resp entityUpdateResponse
	if err := json.NewDecoder(rec.Body).Decode(&resp); err != nil {
		t.Fatalf("failed to decode response: %v", err)
	}
	if resp.Entity != "metadata" {
		t.Errorf("expected entity 'metadata', got %q", resp.Entity)
	}
	if resp.Version != 1 {
		t.Errorf("expected version 1, got %d", resp.Version)
	}
}

func TestHandleFont_PutAndDelete(t *testing.T) {
	h := newTestHub(t)
	s := &server{hub: h}
	project := "testproj"

	// PUT
	body := strings.NewReader(`{"clientId":"c1","baseVersion":0,"font":{"id":"f1","name":"Regular","syntaxId":"s1","metricsId":"m1","metadataId":"d1","outputName":"R.otf","enabled":true}}`)
	req := httptest.NewRequest(http.MethodPut, "/api/font?project="+project, body)
	rec := httptest.NewRecorder()
	handler := s.routes()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("PUT expected 200, got %d: %s", rec.Code, rec.Body.String())
	}

	// DELETE
	body2 := strings.NewReader(`{"clientId":"c1","baseVersion":1,"id":"f1"}`)
	req2 := httptest.NewRequest(http.MethodDelete, "/api/font?project="+project, body2)
	rec2 := httptest.NewRecorder()
	handler.ServeHTTP(rec2, req2)
	if rec2.Code != http.StatusOK {
		t.Fatalf("DELETE expected 200, got %d: %s", rec2.Code, rec2.Body.String())
	}

	var resp entityUpdateResponse
	if err := json.NewDecoder(rec2.Body).Decode(&resp); err != nil {
		t.Fatalf("failed to decode response: %v", err)
	}
	if !resp.Deleted {
		t.Error("expected Deleted=true in response")
	}
}

func TestHandleFont_MethodNotAllowed(t *testing.T) {
	h := newTestHub(t)
	s := &server{hub: h}

	req := httptest.NewRequest(http.MethodGet, "/api/font?project=testproj", nil)
	rec := httptest.NewRecorder()
	s.routes().ServeHTTP(rec, req)

	if rec.Code != http.StatusMethodNotAllowed {
		t.Errorf("expected 405, got %d", rec.Code)
	}
}

func TestProjectAuthorization(t *testing.T) {
	h := newTestHub(t)
	if _, err := h.createProject("private", "project-secret"); err != nil {
		t.Fatal(err)
	}
	handler := (&server{hub: h, allowOrigin: "*"}).routes()
	for _, tc := range []struct {
		method, path, body string
		status             int
	}{
		{http.MethodGet, "/api/project", "", http.StatusOK},
		{http.MethodPut, "/api/project", `{"baseVersion":0}`, http.StatusConflict},
		{http.MethodGet, "/api/project-version", "", http.StatusOK},
		{http.MethodGet, "/api/revisions", "", http.StatusOK},
		{http.MethodPost, "/api/revisions", `{"message":"first draft"}`, http.StatusOK},
		{http.MethodPost, "/api/revisions/revert", `{"id":"missing"}`, http.StatusNotFound},
		{http.MethodPut, "/api/glyph", `{"baseVersion":0,"glyph":{"id":"g"}}`, http.StatusOK},
		{http.MethodDelete, "/api/glyph", `{"baseVersion":1,"id":"g"}`, http.StatusOK},
		{http.MethodPut, "/api/syntax", `{"baseVersion":0,"syntax":{"id":"s"}}`, http.StatusOK},
		{http.MethodDelete, "/api/syntax", `{"baseVersion":1,"id":"s"}`, http.StatusOK},
		{http.MethodPut, "/api/metrics", `{"baseVersion":1,"metrics":{"unitsPerEm":1000}}`, http.StatusOK},
		{http.MethodPut, "/api/metadata", `{"baseVersion":0,"metadata":{"familyName":"Private"}}`, http.StatusOK},
		{http.MethodPut, "/api/font", `{"baseVersion":0,"font":{"id":"f"}}`, http.StatusOK},
		{http.MethodDelete, "/api/font", `{"baseVersion":1,"id":"f"}`, http.StatusOK},
		{http.MethodPut, "/api/font-glyph", `{"glyph":{"id":"g"}}`, http.StatusOK},
		{http.MethodGet, "/api/font-glyphs", "", http.StatusOK},
		{http.MethodDelete, "/api/font-glyph", `{"id":"g"}`, http.StatusOK},
	} {
		t.Run(tc.method+" "+tc.path, func(t *testing.T) {
			path := tc.path + "?project=private&font=f"
			projectRequest(t, handler, tc.method, path, tc.body, "", http.StatusForbidden)
			projectRequest(t, handler, tc.method, path, tc.body, "wrong", http.StatusForbidden)
			body := projectRequest(t, handler, tc.method, path, tc.body, "project-secret", tc.status)
			assertNoProjectVerifier(t, body, "project-secret")
		})
	}
	projectRequest(t, handler, http.MethodGet, "/api/font-glyphs?project=private&font=nested/path", "", "project-secret", http.StatusBadRequest)
	projectRequest(t, handler, http.MethodGet, "/api/project?project=private&password=project-secret", "", "", http.StatusForbidden)
	projectRequest(t, handler, http.MethodPost, "/api/project/auth?project=private", `{"password":"wrong"}`, "project-secret", http.StatusForbidden)
	projectRequest(t, handler, http.MethodPost, "/api/project/auth?project=private", `{"password":"project-secret"}`, "", http.StatusOK)

	req := httptest.NewRequest(http.MethodOptions, "/api/events?project=private", nil)
	req.Header.Set("Origin", "https://example.test")
	rec := serveProjectRequest(t, handler, req, http.StatusNoContent)
	headers := rec.Header().Get("Access-Control-Allow-Headers")
	if !strings.Contains(headers, projectPasswordHeader) || !strings.Contains(headers, adminPasswordHeader) {
		t.Errorf("preflight response does not allow password headers: %q", headers)
	}
}

func TestProjectAuthorizationStorageError(t *testing.T) {
	h := newTestHub(t)
	if err := os.WriteFile(h.projectFile("invalid"), []byte(`{"glyphs":[],"passwordHash":42}`), 0o600); err != nil {
		t.Fatal(err)
	}
	handler := (&server{hub: h}).routes()
	projectRequest(t, handler, http.MethodGet, "/api/font-glyphs?project=invalid&font=f", "", "", http.StatusInternalServerError)
}

func TestProjectPasswordPersistence(t *testing.T) {
	h := newTestHub(t)
	if _, err := h.createProject("private", "first-password"); err != nil {
		t.Fatal(err)
	}
	handler := (&server{hub: h}).routes()
	snapshotPath := "/api/project?project=private"
	passwordPath := "/api/project/password?project=private"
	var doc projectDocument
	if err := json.Unmarshal([]byte(projectRequest(t, handler, http.MethodGet, snapshotPath, "", "first-password", http.StatusOK)), &doc); err != nil {
		t.Fatal(err)
	}
	var revision createRevisionResponse
	body := projectRequest(t, handler, http.MethodPost, "/api/revisions?project=private", `{"message":"before autosave"}`, "first-password", http.StatusOK)
	if err := json.Unmarshal([]byte(body), &revision); err != nil {
		t.Fatal(err)
	}

	projectRequest(t, handler, http.MethodPut, passwordPath, `{"password":"second-password"}`, "wrong", http.StatusForbidden)
	projectRequest(t, handler, http.MethodPut, passwordPath, `{"password":"second-password"}`, "first-password", http.StatusOK)
	projectRequest(t, handler, http.MethodGet, snapshotPath, "", "first-password", http.StatusForbidden)
	save := fmt.Sprintf(`{"baseVersion":%d,"glyphs":[{"id":"saved-glyph"}],"metadata":{"familyName":"Saved Family"},"metricsPresets":[{"id":"saved-metrics"}],"metadataPresets":[{"id":"saved-metadata"}],"fonts":[{"id":"saved-font"}]}`, doc.Version)
	body = projectRequest(t, handler, http.MethodPut, snapshotPath, save, "second-password", http.StatusOK)
	assertNoProjectVerifier(t, body, "second-password")

	handler = (&server{hub: newHub(h.dataDir)}).routes()
	projectRequest(t, handler, http.MethodGet, snapshotPath, "", "first-password", http.StatusForbidden)
	body = projectRequest(t, handler, http.MethodGet, snapshotPath, "", "second-password", http.StatusOK)
	var saved projectResponse
	if err := json.Unmarshal([]byte(body), &saved); err != nil {
		t.Fatal(err)
	}
	for _, field := range []string{"saved-glyph", "Saved Family", "saved-metrics", "saved-metadata", "saved-font"} {
		if !strings.Contains(body, field) {
			t.Fatalf("autosave lost %q across reload", field)
		}
	}
	if saved.FontsVersions["saved-font"] == 0 {
		t.Fatal("snapshot omitted existing font version")
	}
	legacySave := fmt.Sprintf(`{"baseVersion":%d,"glyphs":[{"id":"saved-glyph"}]}`, saved.Version)
	body = projectRequest(t, handler, http.MethodPut, snapshotPath, legacySave, "second-password", http.StatusOK)
	var unchanged projectResponse
	if err := json.Unmarshal([]byte(body), &unchanged); err != nil {
		t.Fatal(err)
	}
	if unchanged.Version != saved.Version || !strings.Contains(body, "saved-font") {
		t.Fatal("legacy no-op save changed the version or discarded fonts")
	}
	revert := fmt.Sprintf(`{"id":%q}`, revision.Revision.ID)
	body = projectRequest(t, handler, http.MethodPost, "/api/revisions/revert?project=private", revert, "second-password", http.StatusOK)
	assertNoProjectVerifier(t, body, "second-password")

	handler = (&server{hub: newHub(h.dataDir)}).routes()
	projectRequest(t, handler, http.MethodGet, snapshotPath, "", "", http.StatusForbidden)
	body = projectRequest(t, handler, http.MethodGet, snapshotPath, "", "second-password", http.StatusOK)
	for _, field := range []string{"saved-glyph", "Saved Family", "saved-metrics", "saved-metadata", "saved-font"} {
		if strings.Contains(body, field) {
			t.Fatalf("revision revert did not remove %q across reload", field)
		}
	}
	projectRequest(t, handler, http.MethodPut, passwordPath, `{"oldPassword":"second-password","password":""}`, "", http.StatusOK)
	handler = (&server{hub: newHub(h.dataDir)}).routes()
	projectRequest(t, handler, http.MethodGet, snapshotPath, "", "", http.StatusOK)
}

func TestProjectAdminPassword(t *testing.T) {
	t.Setenv("CHIRONE_ADMIN_PASSWORD", "")
	handler := (&server{hub: newTestHub(t)}).routes()
	request := func(method, path, body, admin string, status int) {
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set(adminPasswordHeader, admin)
		serveProjectRequest(t, handler, req, status)
	}
	const createPath = "/api/project/create"
	const create = `{"project":"new-project","password":"project-secret"}`
	const setPassword = `{"password":"now-private"}`
	request(http.MethodPost, createPath, create, "", http.StatusForbidden)
	request(http.MethodPost, createPath, create, "ch1r0ne", http.StatusForbidden)
	projectRequest(t, handler, http.MethodPut, "/api/project", `{"baseVersion":0}`, "", http.StatusOK)
	request(http.MethodPut, "/api/project/password", setPassword, "ch1r0ne", http.StatusForbidden)

	t.Setenv("CHIRONE_ADMIN_PASSWORD", "configured-admin")
	request(http.MethodPost, createPath, create, "", http.StatusForbidden)
	request(http.MethodPost, createPath, `{"project":"invalid","password":"caffè"}`, "configured-admin", http.StatusBadRequest)
	request(http.MethodPost, createPath, create, "configured-admin", http.StatusOK)
	request(http.MethodPut, "/api/project/password", setPassword, "", http.StatusForbidden)
	projectRequest(t, handler, http.MethodGet, "/api/project", "", "", http.StatusOK)
	request(http.MethodPut, "/api/project/password", `{"password":" trailing "}`, "configured-admin", http.StatusBadRequest)
	request(http.MethodPut, "/api/project/password", setPassword, "configured-admin", http.StatusOK)
	projectRequest(t, handler, http.MethodGet, "/api/project", "", "", http.StatusForbidden)
	projectRequest(t, handler, http.MethodGet, "/api/project", "", "now-private", http.StatusOK)
}

func TestProjectEventStreamRevokedOnPasswordChange(t *testing.T) {
	h := newTestHub(t)
	if _, err := h.createProject("private", "first-password"); err != nil {
		t.Fatal(err)
	}
	handler := (&server{hub: h}).routes()
	const path = "/api/events?project=private"
	denied, cancelDenied := context.WithCancel(context.Background())
	cancelDenied()
	serveProjectRequest(t, handler, httptest.NewRequest(http.MethodGet, path, nil).WithContext(denied), http.StatusForbidden)

	srv := httptest.NewServer(handler)
	defer srv.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, srv.URL+path, nil)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set(projectPasswordHeader, "first-password")
	res, err := srv.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = res.Body.Close() }()
	if res.StatusCode != http.StatusOK {
		t.Fatalf("open stream: got HTTP %d", res.StatusCode)
	}
	scanner := bufio.NewScanner(res.Body)
	var snapshot string
	for scanner.Scan() {
		if data, ok := strings.CutPrefix(scanner.Text(), "data: "); ok {
			snapshot = data
			break
		}
	}
	if !strings.Contains(snapshot, `"type":"snapshot"`) {
		t.Fatalf("missing stream snapshot: %s (%v)", snapshot, scanner.Err())
	}
	assertNoProjectVerifier(t, snapshot, "first-password")

	projectRequest(t, handler, http.MethodPut, "/api/project/password?project=private", `{"password":"second-password"}`, "first-password", http.StatusOK)
	projectRequest(t, handler, http.MethodPut, "/api/glyph?project=private", `{"baseVersion":0,"glyph":{"id":"post-rotation"}}`, "second-password", http.StatusOK)
	for scanner.Scan() {
		if scanner.Text() != "" {
			t.Fatalf("stale stream sent data after password change: %s", scanner.Text())
		}
	}
	if err := scanner.Err(); err != nil {
		t.Fatalf("stale stream did not close cleanly: %v", err)
	}
}

func projectRequest(t *testing.T, handler http.Handler, method, path, body, password string, status int) string {
	t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	if password != "" {
		req.Header.Set(projectPasswordHeader, password)
	}
	return serveProjectRequest(t, handler, req, status).Body.String()
}

func serveProjectRequest(t *testing.T, handler http.Handler, req *http.Request, status int) *httptest.ResponseRecorder {
	t.Helper()
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != status {
		t.Fatalf("%s %s: got HTTP %d, want %d: %s", req.Method, req.URL.Path, rec.Code, status, rec.Body)
	}
	return rec
}

func assertNoProjectVerifier(t *testing.T, body, password string) {
	t.Helper()
	if strings.Contains(body, `"passwordHash"`) || strings.Contains(body, hashPassword(password)) {
		t.Fatal("response contains a project password verifier")
	}
}

func int64Ptr(v int64) *int64 {
	return &v
}
