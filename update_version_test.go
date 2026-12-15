package main

import "testing"

func TestReleaseCandidateOrdering(t *testing.T) {
	order := []string{"0.4.2", "0.5.0-rc.1", "0.5.0-rc.10", "0.5.0", "0.5.1-rc.1", "0.10.0"}
	for i, v := range order {
		if _, err := versionParts(v); err != nil {
			t.Fatal(v, err)
		}
		for j, w := range order {
			d := compareVersions(v, w)
			if (d < 0) != (i < j) || (d > 0) != (i > j) {
				t.Fatal(v, w, d)
			}
		}
	}
	for _, v := range []string{"-0.1.2", "0.05.0", "0.5.0-rc.0", "0.5.0-rc.01", "0.5.0-rc.+1", "0.5.0-rc.1.extra", "0.5.0-beta"} {
		if _, err := versionParts(v); err == nil {
			t.Fatal("accepted", v)
		}
	}
}
