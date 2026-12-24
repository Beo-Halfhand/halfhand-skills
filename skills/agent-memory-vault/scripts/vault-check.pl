#!/usr/bin/env perl
# vault-check.pl: check an agent memory vault for secrets and broken structure.
#
#   perl vault-check.pl <vault folder>
#
# Fails (exit 1) on:
#   - a secret-shaped value in any text file (keys, tokens, private keys, seed-phrase lines, keys in URLs)
#   - a file whose name says it must never be in a vault (.env, key files, wallet and seed files)
#   - a file or folder it can't open, or that isn't a plain file (it was not checked)
#   - a value-shaped cell in KEY-INDEX.md (it holds names and locations only)
#   - any unsigned line under "## Entries" in INBOX.md, or no such heading
#   - a missing front-door file, or a ROUTER.md over 8 KB
#   - a day log not named logs/<machine>/YYYY-MM-DD.md
#   - a [[wikilink]] that points at no note or file
# Warns (exit 0) on: notes over 50 KB (not in an archive), template placeholders left in,
# a link to a folder (it doesn't look behind those).
#
# Prints file:line and the rule name. Never prints the matching text.
use strict;
use warnings;
BEGIN { eval { require File::Find; require Cwd; 1 } or do { print STDERR "vault-check: perl's core modules are missing (File::Find). On Debian/Ubuntu, as root: apt-get update && apt-get install -y perl (put sudo in front if you are not root)\n"; exit 2 } }
use File::Find;
use File::Spec;

my $root = shift @ARGV or do { print STDERR "usage: perl vault-check.pl <vault folder>\n"; exit 2 };
-d $root or do { print STDERR "vault-check: ", shown($root), " is not a folder\n"; exit 2 };
$root = Cwd::abs_path($root) // $root;    # the vault may be a link to a synced folder: check the real one
opens($root) or do { print STDERR "vault-check: ", shown($root), " can't be opened\n"; exit 2 };
sub opens { opendir(my $d, $_[0]) or return 0; my @x = readdir $d; closedir $d; return scalar @x }    # really try: the mode bits don't know what the system refuses

my (@fail, @warn, @RULES);
# A secret can be in the name of a file or a folder too. A part of the path that looks like one is hidden whole, and so is
# the whole path when only the parts together do. Control characters become ?, so a name can't write a line of its own here.
sub secretish { my $c = shift; (my $bare = $c) =~ s/\.[A-Za-z0-9]{1,8}$//; return 1 if $c =~ /(?:[a-z]{3,8} ){11}[a-z]{3,8}/; return scalar grep { $c =~ $_->[1] || $bare =~ $_->[1] } @RULES }
sub odd_name { my $p = shift; return secretish($p) || grep { secretish($_) } split m{/}, $p }
sub shown {
  my ($s, $line) = @_;    # the line number comes by itself: a name can end in digits too
  $s = join '/', map { secretish($_) ? '(hidden)' : $_ } split m{/}, $s, -1;
  $s = '(hidden)' if secretish($s);
  $s =~ s/[\x00-\x1f\x7f]/?/g;
  return $s . ($line ? ":$line" : '');
}
sub fail { push @fail, shown($_[0], $_[2]) . ": $_[1]" }    # file, what, line
sub warn_ { push @warn, shown($_[0], $_[2]) . ": $_[1]" }

# --- secret-shaped values (the same families as the prepublish-leak-check skill) ---
my $NAMED = qr/(?:SECRET|TOKEN(?!IZ)|PASSWORD|PASSWD|(?:API|PRIVATE|ACCESS)_?KEY|SEED|MNEMONIC)[A-Za-z0-9_]{0,64}["'*`]{0,8}/i;    # a name, maybe in quotes, bold or backticks
my $SPACED = qr/(?:(?:API|PRIVATE|ACCESS|SECRET)[ _-]?KEYS?(?![._-](?:owner|location|place|name|rotation|rotated|policy)\b)(?:[._-][A-Za-z0-9_.-]{1,64})?|(?:SECRET|TOKEN|PASSWORD|PASSWD|SEED|MNEMONIC)[.-][A-Za-z0-9_.-]{1,64})["'*`]{0,8}/i;    # the same in plain words, or with more behind a - or a dot: only with a value that has a digit in it, or 16 letters in a row right behind a plain key name ("Secret key: OPENWEATHER_API_KEY" is a name, and fine)
@RULES = (
  ['private key',        qr/-----BEGIN [A-Z ]*PRIVATE KEY/],
  ['api key',            qr/\b(?:sk-ant-[\w-]{10,}|sk-[A-Za-z0-9_-]{32,}|AIza[0-9A-Za-z_-]{35}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|A[KS]IA[0-9A-Z]{16}|glpat-[A-Za-z0-9_-]{20,}|(?:hf|npm)_[A-Za-z0-9]{30,}|gsk_[A-Za-z0-9]{30,}|whsec_[A-Za-z0-9+\/=]{24,}|SG\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}|xai-[A-Za-z0-9]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,})/],
  ['network-prefixed project id', qr/\b(?:mainnet|preprod|preview|testnet)[A-Za-z0-9]{32}\b/],
  ['64-hex value',       qr/(?<![0-9a-z])(?:0x)?[0-9a-f]{64}(?![0-9a-z])/i],
  ['secret assignment',  qr/$NAMED\s{0,20}[=:]["'*`\s]{0,24}[A-Za-z0-9+\/_.-]{12,}/i],
  ['secret assignment',  qr/$SPACED\s{0,20}[=:]["'*`\s]{0,24}(?=[A-Za-z0-9+\/_.-]{0,200}\d)[A-Za-z0-9+\/_.-]{12,}/i],
  ['secret assignment',  qr/(?:API|PRIVATE|ACCESS|SECRET)[ _-]?KEYS?["'*`]{0,8}\s{0,20}[=:]["'*`\s]{0,24}[A-Za-z]{16,}/i],
  ['secret assignment',  qr/$NAMED\s{0,20}=\s{0,20}["']?(?!\$[A-Za-z_])[^\s"'`<>{}]{12,}/i],
  ['key in url',         qr/[?&](?:[a-z]{1,20}[_-]){0,3}(?:api[_-]?key|project_?id|auth|token|secret|sig|signature)=[^&\s"'<\$]{8,}/i],
  ['key in url',         qr/[?&](?!(?:sort|order|group|issue|selected[_-]issue|primary|foreign|cache|utm)[_-]key=)(?:[a-z]{1,20}[_-]){0,3}key=[^&\s"'<\$]{8,}/i],    # not sort_key=created_at
  ['password in url',    qr/[?&](?:[a-z]{1,20}[_-]){0,3}(?:password|passwd|pwd)=[^&\s"'<\$]{6,}/i],
  ['password in url',    qr{//[^/\s:@'"]*:(?!\$[A-Za-z_\{\(])[^@\s/'"<]{6,}@}],
  ['bearer token',       qr/Bearer\s+[A-Za-z0-9._~+\/-]{20,}/],
  ['bearer token',       qr/\bbearer:?\s+(?=[A-Za-z0-9._~+\/-]{0,200}\d)(?=[A-Za-z0-9._~+\/-]{0,200}(?:[A-Za-z]\d|\d[A-Za-z]))[A-Za-z0-9._~+\/-]{20,}/i],    # not "the ring bearer 2026-reunion-weekend"
  ['json web token',     qr/\beyJ[A-Za-z0-9_-]{8,2000}\.[A-Za-z0-9_-]{8,}/],
  ['seed phrase',        qr/(?:seed|mnemonic|recovery|secret)[\s_]{0,20}(?:phrase|words)?["'*`]{0,8}\s{0,20}[:=]["'*`\s]{0,24}(?:[a-z]{3,8}\s+){11,}[a-z]{3,8}/i],
  ['seed phrase',        qr/^\s*(?:\d+[.)]?\s*)?(?:[a-z]{3,8}\s+){11}(?:(?:[a-z]{3,8}\s+){3}){0,4}[a-z]{3,8}\s*$/],
);
my $FORBIDDEN = qr{(?:^|/)(?:\.env[^/]*|[^/]*\.(?:env|pem|key|p12|pfx|jks)|id_(?:rsa|ed25519|ecdsa)[^/]*|[^/]*(?:seed|mnemonic)[^/]*\.(?:txt|json|hex)|seed|mnemonic|[^/]*wallet[^/]*\.(?:json|dat)|[^/]*credentials[^/]*\.(?:json|txt|csv))$}i;

# --- collect files ---
my (@files, %notes);
find({ no_chdir => 1, wanted => sub {
  my $p = $File::Find::name;
  my $rel = File::Spec->abs2rel($p, $root);
  if (-d $p) {
    if ($p eq $root) { return }
    elsif ($p =~ m{/(?:\.git|\.obsidian|\.trash|node_modules)$}) { $File::Find::prune = 1 }
    elsif (-l $p) { warn_($rel, 'link to a folder: what is behind it was not checked') }
    elsif (!opens($p)) { $File::Find::prune = 1; fail($rel, 'folder that could not be opened: not checked') }
    return;
  }
  if (!-f $p) { fail($rel, 'not a plain file, or a link to nothing: not checked'); return }
  push @files, $rel;
} }, $root);
@files = sort @files;
@files or do { print STDERR "vault-check: no files in ", shown($root), "\n"; exit 2 };
for my $f (@files) { my ($base) = $f =~ m{([^/]+)$}; $notes{lc $f} = 1; $notes{lc $base} = 1 }    # ![[picture.png]] names the file
for my $f (grep { /\.md$/ } @files) {
  (my $noext = $f) =~ s/\.md$//;
  my ($base) = $noext =~ m{([^/]+)$};
  $notes{lc $noext} = 1; $notes{lc $base} = 1;
}

# --- front door ---
for my $need (qw(ROUTER.md RULES.md CORE.md INBOX.md DECISIONS.md LESSONS.md KEY-INDEX.md HOME.md)) {
  fail($need, 'missing front-door file') unless -f "$root/$need";
}
if (-f "$root/ROUTER.md") {
  my $size = -s "$root/ROUTER.md";
  fail('ROUTER.md', "router is $size bytes (max 8192): move detail into a topic home") if $size > 8192;
}

# --- every file ---
my $binary = 0;
for my $f (@files) {
  fail($f, 'the name of the file looks like a secret') if odd_name($f);
  fail($f, 'file that must never be in a vault') if $f =~ $FORBIDDEN && $f !~ m{(?:^|/)\.gitignore$};
  my $path = "$root/$f";
  my $size = -s $path;
  open(my $fh, '<:raw', $path) or do { fail($f, 'file that could not be opened: not checked'); next };
  local $/; my $buf = <$fh>; close $fh;
  if ($size && (!defined $buf || length($buf) < $size)) { fail($f, 'file that could not be read to its end: not checked'); next }
  $buf =~ s/\0//g if defined $buf && ($f =~ /\.(?:md|txt|json|csv|ya?ml|toml|env|log)$/i || $buf =~ /^(?:\xFF\xFE|\xFE\xFF)/);    # text all the same: UTF-16, or a stray zero byte
  next if !defined $buf;    # an empty file
  if (index($buf, "\0") >= 0) { $binary++; next }
  warn_($f, 'note over 50 KB: split it or move the older part into archive/') if $f =~ /\.md$/ && $size > 50 * 1024 && $f !~ m{(?:^|/)(?:inbox-)?archive/};

  my @lines = split /\n/, $buf, -1;
  my $in_fence = 0; my $in_entries = 0; my $seen_entries = 0; my $is_inbox = ($f eq 'INBOX.md'); my $is_keys = ($f eq 'KEY-INDEX.md');
  for my $i (0 .. $#lines) {
    my $line = $lines[$i]; my $at = $i + 1;
    for my $r (@RULES) { if ($line =~ $r->[1]) { fail($f, $r->[0], $at); last } }
    next unless $f =~ /\.md$/;
    # inbox entries must be signed
    if ($is_inbox) {
      if ($line =~ /^##\s+Entries\s*$/) { $in_entries = $seen_entries = 1 }
      elsif ($line =~ /^##\s/) { $in_entries = 0 }
      elsif ($in_entries && $line =~ /\S/ && substr($line, -400) !~ /(?:—|--)\s*[^\s()][^()]*\([^()]+\)\s*\|\s*\d{4}-\d{2}-\d{2}\s*$/) {
        fail($f, 'inbox entry not signed "— <agent> (<machine>) | YYYY-MM-DD"', $at);
      }
    }
    if ($line =~ /^\s*```/) { $in_fence = !$in_fence; next }
    warn_($f, 'template placeholder left in', $at) if $line =~ /\{\{[A-Z]+\}\}|<(?:VAULT PATH|AGENT NAME|MACHINE NAME|LOG FOLDER)>/;
    next if $in_fence;
    (my $text = $line) =~ s/`[^`]*`//g;    # a link in inline code is an example

    # wikilinks
    while ($text =~ /\[\[([^\[\]|#]{1,1000})(?:#(?:[^\[\]|]|\[(?!\[))*)?(?:\|(?:[^\[\]]|\[(?!\[))*)?\]\]/g) {
      my $t = $1; $t =~ s/^\s+|\s+$//g; $t =~ s/\\$//; $t =~ s/\.md$//; $t =~ s{^\./}{};    # \| is how a table writes |
      fail($f, 'wikilink to a note that does not exist', $at) unless $notes{lc $t};
    }
    # key index: names and locations only
    if ($is_keys && $line =~ /^\s*\|/ && $line !~ /^\s*\|[\s:|-]+$/) {
      for my $cell (split /\|/, $line) {
        $cell =~ s/`[^`]*`//g;    # `ENV_VAR_NAME` is a name, fine
        if ($cell =~ /(?<![\w\/.+=-])(?=[A-Za-z0-9+\/_=-]*\d)(?=[A-Za-z0-9+\/_=-]*[A-Za-z])[A-Za-z0-9+\/_=-]{20,}(?![\w\/-]|\.\w)/) {
          fail($f, 'KEY-INDEX cell looks like a value, not a name or a place', $at); last;
        }
      }
    }
  }
  fail($f, 'no "## Entries" heading: entries were not checked') if $is_inbox && !$seen_entries;
}

# --- day logs ---
for my $f (grep { m{^logs/} } @files) {
  next if $f =~ m{^logs/README\.md$} || $f =~ m{^logs/inbox-archive/\d{4}-\d{2}\.md$} || $f =~ m{/archive/} || $f =~ m{/\.(?:gitkeep|DS_Store)$};
  fail($f, 'day log must be logs/<machine>/YYYY-MM-DD.md') unless $f =~ m{^logs/[a-z0-9][a-z0-9-]*/\d{4}-\d{2}-\d{2}\.md$};
}

print "warn  $_\n" for @warn;
print "FAIL  $_\n" for @fail;
my $n = scalar @files;
if (@fail) { print "vault-check: " . scalar(@fail) . " problem(s) in $n files" . ($binary ? ", $binary binary, not read" : "") . "\n"; exit 1 }
print "vault-check: clean ($n files" . ($binary ? ", $binary binary, not read" : "") . (@warn ? ", " . scalar(@warn) . " warning(s)" : "") . ")\n";
exit 0;
