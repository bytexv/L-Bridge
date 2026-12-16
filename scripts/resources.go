// Build Windows Explorer resources from the same version and icon as the release.
// This helper runs on the build host. None of its dependencies ship in L-Bridge.
package main

import (
	"bytes"
	"log"
	"os"
	"strings"

	"github.com/tc-hib/winres"
	"github.com/tc-hib/winres/version"
)

func check(err error) {
	if err != nil {
		log.Fatal(err)
	}
}

func main() {
	if len(os.Args) != 3 {
		log.Fatal("usage: go run ./scripts VERSION OUTPUT.syso")
	}
	ver := os.Args[1]
	raw, err := os.ReadFile("scripts/L-Bridge.ico")
	check(err)
	icon, err := winres.LoadICO(bytes.NewReader(raw))
	check(err)
	var resources winres.ResourceSet
	check(resources.SetIcon(winres.ID(1), icon))

	var info version.Info
	for name, value := range map[string]string{
		version.ProductName:      "L-Bridge",
		version.FileDescription:  "L-Bridge desktop workspace",
		version.OriginalFilename: "L-Bridge.exe",
		version.InternalName:     "L-Bridge",
	} {
		check(info.Set(version.LangDefault, name, value))
	}
	info.SetProductVersion(ver)
	info.SetFileVersion(ver)
	info.Flags.Prerelease = strings.Contains(ver, "-rc.")
	resources.SetVersionInfo(info)

	var obj bytes.Buffer
	check(resources.WriteObject(&obj, winres.ArchAMD64))
	check(os.WriteFile(os.Args[2], obj.Bytes(), 0600))
}
