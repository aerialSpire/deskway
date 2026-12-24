// Command deskway-server runs the Deskway rendezvous server.
package main

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"

	"golang.org/x/crypto/acme/autocert"

	"deskway/internal/server"
	"deskway/web"
)

func main() {
	if len(os.Args) > 1 {
		switch os.Args[1] {
		case "licenses":
			notices, err := fs.ReadFile(web.Files(), "legal/THIRD-PARTY-NOTICES.txt")
			if err != nil {
				log.Fatal(err)
			}
			if _, err := os.Stdout.Write(notices); err != nil {
				log.Fatal(err)
			}
			return
		case "admin-link":
			os.Exit(adminLinkCommand(os.Args[2:], os.Stdout))
		case "-supports-upgrade":
			// The installer probes with a flag so older servers exit without starting.
			return
		case "upgrade":
			os.Exit(upgradeCommand(os.Args[2:]))
		case "upgrade-check":
			os.Exit(upgradeCheckCommand(os.Args[2:]))
		case "remote-mcp-check":
			os.Exit(remoteMCPCheckCommand(os.Args[2:]))
		case "relay":
			os.Exit(relayCommand(os.Args[2:]))
		}
	}
	o, err := parseOptions(os.Args[1:], os.Stderr)
	if errors.Is(err, flag.ErrHelp) {
		os.Exit(0)
	}
	if err != nil {
		if !errors.Is(err, errUsage) {
			fmt.Fprintln(os.Stderr, err)
		}
		os.Exit(2)
	}
	var https, guide net.Listener
	if o.local {
		https, guide, err = server.ListenLocal(o.listen, o.guideAddr)
		if err != nil {
			if o.supervised {
				reportHostBindError(os.Stdout, err)
			}
			log.Fatal(err)
		}
	}

	// The server holds the state file for as long as it runs.
	store, err := server.OpenStore(o.dataPath)
	if errors.Is(err, server.ErrLocked) {
		log.Fatalf("%s is in use: another deskway-server is running", o.dataPath)
	}
	if err != nil {
		log.Fatal(err)
	}
	store.SetLimits(o.limits)
	defer store.Close()
	if !o.local && !store.HasAdmin() {
		log.Printf("no admin yet, run admin-link as the service user, e.g. sudo -u deskway deskway-server admin-link -data %q -url https://YOUR_DOMAIN", o.dataPath)
	}

	var (
		tlsConfig   *tls.Config
		guideServer *http.Server
		ca          *server.LocalCA
		hostname    string
	)
	switch {
	case o.local:
		hostname, err = server.LocalHostname()
		if err != nil {
			log.Fatal(err)
		}
		if o.localName == "" {
			o.localName = hostname[:min(len(hostname), 40)]
		}
		ca, err = server.OpenLocalCA(filepath.Dir(o.dataPath), o.localName, hostname)
		if err != nil {
			log.Fatal(err)
		}
		hostname = ca.Hostname()
		httpsPort := uint16(https.Addr().(*net.TCPAddr).Port)
		handler, err := ca.GuideHandler(web.Files(), httpsPort)
		if err != nil {
			log.Fatal(err)
		}
		guideServer = &http.Server{Handler: handler, ReadHeaderTimeout: 10 * time.Second}
		tlsConfig = ca.TLSConfig()
	case o.domain != "":
		// The certificate comes through the HTTPS port itself, so port 80 can stay closed.
		m := &autocert.Manager{
			Prompt:     autocert.AcceptTOS,
			HostPolicy: autocert.HostWhitelist(o.domain),
			Cache:      autocert.DirCache(filepath.Join(filepath.Dir(o.dataPath), "certs")),
		}
		tlsConfig = m.TLSConfig()
	case o.tlsCert != "":
		cert, err := tls.LoadX509KeyPair(o.tlsCert, o.tlsKey)
		if err != nil {
			log.Fatal(err)
		}
		tlsConfig = &tls.Config{Certificates: []tls.Certificate{cert}, NextProtos: []string{"h2", "http/1.1"}}
	}

	turnCfg := server.TURNConfig{PublicIP: o.publicIP, Port: o.turnPort, Secret: store.TURNSecret, MinPort: uint16(o.turnMin), MaxPort: uint16(o.turnMax), AllowPrivatePeers: o.turnPriv, AccountMbps: o.relayMbps}
	if o.publicIP != "" {
		var secureRelay net.Listener
		if tlsConfig != nil {
			host := o.domain
			if host == "" {
				host, err = turnTLSHost(tlsConfig.Certificates[0], o.turnHost)
				if err != nil {
					log.Fatal(err)
				}
			} else if net.ParseIP(host) != nil {
				log.Fatal("TURN over TLS requires -domain to be a DNS hostname")
			}
			listener, err := net.Listen("tcp", o.listen)
			if err != nil {
				log.Fatal(err)
			}
			_, port, err := net.SplitHostPort(listener.Addr().String())
			if err != nil {
				log.Fatal(err)
			}
			turnCfg.TLSAddr = net.JoinHostPort(host, port)
			https, secureRelay = server.SplitTLS(listener, tlsConfig.Clone(), 10*time.Second)
		}
		t, err := server.StartTURN(turnCfg, secureRelay)
		if err != nil {
			log.Fatal(err)
		}
		defer t.Close()
		log.Printf("TURN relay on port %d", o.turnPort)
		if turnCfg.TLSAddr != "" {
			log.Printf("TURN over TLS at %s", turnCfg.TLSAddr)
		}
	}
	var stunURLs []string
	if o.stun != "" {
		stunURLs = strings.Split(o.stun, ",")
	}

	s := server.New(store, turnCfg, stunURLs, web.Files())
	var mdns *server.MDNS
	if ca != nil {
		fingerprint := ca.Fingerprint()
		guideTCP := guide.Addr().(*net.TCPAddr)
		mdns, err = server.StartMDNS(hostname, o.localName, fingerprint, https.Addr().(*net.TCPAddr), guideTCP)
		if err != nil {
			log.Printf("mDNS for %s.local: %v", hostname, err)
		} else {
			log.Printf("mDNS advertising %s.local", hostname)
		}
		s.EnableLocalMode(ca, uint16(guideTCP.Port), mdns)
	}
	s.ServeClients(clientDirectory(o.dataPath, o.clients))
	if o.remoteMCP {
		origin := o.mcpOrigin
		if origin == "" && tlsConfig != nil {
			host := o.domain
			if host == "" {
				host, _ = turnTLSHost(tlsConfig.Certificates[0], o.turnHost)
			}
			_, port, _ := net.SplitHostPort(o.listen)
			if host != "" && port != "" && port != "0" {
				if port != "443" && port != "https" {
					host = net.JoinHostPort(host, port)
				}
				origin = "https://" + host
			}
		}
		if err := s.EnableRemoteMCP(origin); err != nil {
			log.Fatal(err)
		}
	}
	srv := &http.Server{
		Addr:              o.listen,
		TLSConfig:         tlsConfig,
		Handler:           s.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
	}
	// A stop (systemd, Ctrl+C) withdraws the LAN announcement, closes both listeners and
	// every WebSocket, and saves state before exiting.
	signals, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	serveErr := make(chan error, 2)
	if guideServer != nil {
		log.Printf("guide listening on %s", guide.Addr())
		go func() { serveErr <- guideServer.Serve(guide) }()
	}
	actualAddr := o.listen
	if ca != nil {
		actualAddr = https.Addr().String()
	}
	log.Printf("listening on %s", actualAddr)
	go func() {
		switch {
		case ca != nil:
			serveErr <- srv.ServeTLS(https, "", "")
		case https != nil:
			serveErr <- srv.Serve(https)
		case tlsConfig != nil:
			serveErr <- srv.ListenAndServeTLS("", "")
		default:
			serveErr <- srv.ListenAndServe()
		}
	}()
	if ca != nil {
		log.Printf("local CA SHA-256 fingerprint %s", ca.Fingerprint())
		if !store.HasAdmin() {
			host, port, _ := net.SplitHostPort(actualAddr)
			if net.ParseIP(host).IsUnspecified() {
				host = "localhost"
			}
			origin := "https://" + net.JoinHostPort(host, port)
			log.Printf("no admin yet, run deskway-server admin-link -data %q -url %s", o.dataPath, origin)
		}
	}
	if o.supervised {
		go serveHost(s, ca, stop)
	}
	var serveError error
	select {
	case <-signals.Done():
	case serveError = <-serveErr:
	}
	if mdns != nil {
		mdns.Close()
	}
	s.StopMCP()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	var shutdown sync.WaitGroup
	if guideServer != nil {
		shutdown.Go(func() { _ = guideServer.Shutdown(ctx) })
	}
	_ = srv.Shutdown(ctx)
	shutdown.Wait()
	s.Shutdown()
	if serveError != nil && !errors.Is(serveError, http.ErrServerClosed) {
		log.Fatal(serveError)
	}
	log.Printf("stopped")
}

func turnTLSHost(pair tls.Certificate, host string) (string, error) {
	cert := pair.Leaf
	if cert == nil {
		var err error
		cert, err = x509.ParseCertificate(pair.Certificate[0])
		if err != nil {
			return "", err
		}
	}
	if host == "" && len(cert.DNSNames) == 1 && !strings.Contains(cert.DNSNames[0], "*") {
		host = cert.DNSNames[0]
	}
	if host == "" {
		return "", errors.New("set -public-host to the public hostname covered by the TLS certificate")
	}
	if net.ParseIP(host) != nil || strings.Contains(host, "*") || cert.VerifyHostname(host) != nil {
		return "", fmt.Errorf("TURN hostname %q must be a DNS name covered by the TLS certificate", host)
	}
	return host, nil
}

func upgradeCheckCommand(args []string) int {
	flags := flag.NewFlagSet("upgrade-check", flag.ExitOnError)
	dataPath := flags.String("data", "deskway-data/state.json", "state file")
	stateOnly := flags.Bool("state-only", false, "check the state format without checking computers")
	flags.Parse(args)
	if flags.NArg() != 0 {
		flags.Usage()
		return 2
	}
	if *stateOnly {
		if err := server.CheckStateFormat(*dataPath); err != nil {
			log.Print(err)
			return 2
		}
		return 0
	}
	ready, err := server.UpgradeCheck(*dataPath, os.Stdout)
	if err != nil {
		log.Print(err)
		return 2
	}
	if !ready {
		return 1
	}
	return 0
}

// errUsage is a parse failure the flag set already explained, with the usage.
var errUsage = errors.New("usage")

// options is the server's command line, checked for combinations that cannot work.
type options struct {
	listen, guideAddr, localName, mcpOrigin, domain, tlsCert, tlsKey string
	turnHost, publicIP, stun, dataPath, clients                      string
	local, supervised, remoteMCP, turnPriv                           bool
	turnPort, turnMin, turnMax, relayMbps                            int
	limits                                                           server.Limits
}

func parseOptions(args []string, output io.Writer) (options, error) {
	flags := flag.NewFlagSet("deskway-server", flag.ContinueOnError)
	flags.SetOutput(output)
	flags.Usage = func() {
		fmt.Fprintln(output, "Usage: deskway-server [flags]")
		fmt.Fprintln(output, "       deskway-server admin-link [-if-needed [-check]] [-data FILE] -url ORIGIN")
		fmt.Fprintln(output, "       deskway-server upgrade-check [-data FILE] [-state-only]")
		fmt.Fprintln(output, "       deskway-server licenses")
		fmt.Fprintln(output, "       deskway-server remote-mcp-check [-data FILE] [-clients DIR]")
		fmt.Fprintln(output, "       "+upgradeUsage)
		fmt.Fprintln(output, "       "+relayUsage)
		flags.PrintDefaults()
	}
	var o options
	dataPath, clients := clientOptions(flags)
	flags.StringVar(&o.listen, "listen", "127.0.0.1:8080", "HTTP or HTTPS listen address")
	flags.BoolVar(&o.local, "local", false, "use LAN HTTPS with a local CA, without STUN or TURN")
	flags.StringVar(&o.guideAddr, "guide-listen", "", "local mode's plain HTTP certificate guide listen address")
	flags.StringVar(&o.localName, "local-name", "", "local mode's advertised computer name (up to 40 characters; defaults to the hostname)")
	flags.BoolVar(&o.supervised, "host-supervised", false, "local mode managed by Deskway Host over stdin and stdout")
	flags.BoolVar(&o.remoteMCP, "remote-mcp", false, "allow applications to connect to this server over MCP with OAuth")
	flags.StringVar(&o.mcpOrigin, "mcp-public-url", "", "public HTTPS origin for remote MCP when the server cannot infer it")
	flags.StringVar(&o.domain, "domain", "", "domain name; gets a Let's Encrypt certificate automatically (listen on :443)")
	flags.StringVar(&o.tlsCert, "tls-cert", "", "TLS certificate file")
	flags.StringVar(&o.tlsKey, "tls-key", "", "TLS key file")
	flags.StringVar(&o.turnHost, "public-host", "", "public TURN hostname for a TLS certificate without a single concrete DNS name")
	flags.StringVar(&o.publicIP, "public-ip", "", "public IP; enables the TURN relay")
	flags.IntVar(&o.turnPort, "turn-port", turnDefaultPort, "TURN port (UDP and TCP)")
	flags.IntVar(&o.turnMin, "turn-min-port", turnDefaultMin, "lowest TURN relay port")
	flags.IntVar(&o.turnMax, "turn-max-port", turnDefaultMax, "highest TURN relay port")
	flags.BoolVar(&o.turnPriv, "turn-allow-private-for-tests", false, "let TURN reach private addresses; for tests on one machine only")
	flags.StringVar(&o.stun, "stun", "", "comma-separated STUN URLs when TURN is off")
	flags.IntVar(&o.relayMbps, "relay-account-mbps", 30, "each account's share of the TURN relay, both directions together, in Mbit/s")
	flags.IntVar(&o.limits.HostsPerAccount, "max-hosts", server.DefaultLimits.HostsPerAccount, "computers an account may have")
	flags.IntVar(&o.limits.ProxiedPerHost, "max-proxied", server.DefaultLimits.ProxiedPerHost, "phones, tablets, emulators and simulators a computer may have turned on")
	if err := flags.Parse(args); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return o, err
		}
		return o, errUsage
	}
	o.dataPath, o.clients = *dataPath, *clients
	if o.limits.HostsPerAccount < 1 || o.limits.ProxiedPerHost < 0 {
		return o, errors.New("-max-hosts must be at least 1 and -max-proxied at least 0")
	}
	if flags.NArg() != 0 {
		flags.Usage()
		return o, errUsage
	}
	if o.local {
		if o.domain != "" || o.tlsCert != "" || o.tlsKey != "" || o.publicIP != "" || o.stun != "" || o.remoteMCP {
			return o, errors.New("-local cannot be combined with -domain, -tls-cert, -tls-key, -public-ip, -stun, or -remote-mcp")
		}
		if o.guideAddr == "" {
			return o, errors.New("-local requires -guide-listen")
		}
	} else if o.guideAddr != "" || o.localName != "" || o.supervised {
		return o, errors.New("-guide-listen, -local-name and -host-supervised require -local")
	}
	return o, nil
}

func clientOptions(flags *flag.FlagSet) (*string, *string) {
	dataPath := flags.String("data", "deskway-data/state.json", "state file")
	clients := flags.String("clients", "", "folder of the AI client programs to hand out (default: clients beside the state file)")
	return dataPath, clients
}

func clientDirectory(dataPath, clients string) string {
	if clients == "" {
		return filepath.Join(filepath.Dir(dataPath), "clients")
	}
	return clients
}

func remoteMCPCheckCommand(args []string) int {
	flags := flag.NewFlagSet("remote-mcp-check", flag.ExitOnError)
	dataPath, clients := clientOptions(flags)
	flags.Parse(args)
	if flags.NArg() != 0 {
		flags.Usage()
		return 2
	}
	if err := server.CheckRemoteMCP(*dataPath, clientDirectory(*dataPath, *clients)); err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	fmt.Println("Remote MCP preflight passed.")
	return 0
}

// adminLinkCommand takes only the account links lock, so it can run while the server
// holds the state lock. Use the server's origin, including any non-default port.
func adminLinkCommand(args []string, out io.Writer) int {
	flags := flag.NewFlagSet("admin-link", flag.ExitOnError)
	dataPath := flags.String("data", "deskway-data/state.json", "state file")
	origin := flags.String("url", "", "Deskway HTTPS origin (HTTP is allowed on loopback)")
	ifNeeded := flags.Bool("if-needed", false, "issue a link only when the admin needs a password")
	check := flags.Bool("check", false, "with -if-needed, report setup without issuing a link")
	flags.Parse(args)
	u, err := url.Parse(*origin)
	if flags.NArg() != 0 || *check && !*ifNeeded || err != nil || u.Hostname() == "" || u.User != nil ||
		(u.Path != "" && u.Path != "/") || u.ForceQuery || u.RawQuery != "" || strings.Contains(*origin, "#") {
		flags.Usage()
		return 2
	}
	ip := net.ParseIP(u.Hostname())
	if u.Scheme != "https" && !(u.Scheme == "http" && (u.Hostname() == "localhost" || ip.IsLoopback())) {
		flags.Usage()
		return 2
	}
	if *check {
		needed, err := server.AdminNeedsSetup(*dataPath)
		if err != nil {
			log.Print(err)
			return 1
		}
		if needed {
			fmt.Fprintln(out, "setup")
		}
		return 0
	}
	issue := server.IssueAdminLink
	if *ifNeeded {
		issue = server.IssueAdminLinkIfNeeded
	}
	link, err := issue(*dataPath)
	if err != nil {
		log.Print(err)
		return 1
	}
	if link != "" {
		fmt.Fprintln(out, u.Scheme+"://"+u.Host+link)
	}
	return 0
}
