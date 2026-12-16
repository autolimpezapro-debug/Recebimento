<?php
/** Recebimento Drilling — v3.78.1: leitor de texto de PDF em PHP puro (fontes CID/Identity-H com ToUnicode, como DANFE/DACTE/boleto). Usado quando o servidor não tem pdftotext. */
if (!defined('DATA_DIR')) { http_response_code(403); exit; }

function ptx_stream(string $obj): string {
    $p = strpos($obj, 'stream'); if ($p === false) return '';
    $d = substr($obj, $p + 6); $d = ltrim($d, "\r\n") === $d ? $d : (str_starts_with($d, "\r\n") ? substr($d, 2) : substr($d, 1));
    $e = strrpos($d, 'endstream'); if ($e !== false) $d = rtrim(substr($d, 0, $e), "\r\n");
    $head = substr($obj, 0, $p);
    if (str_contains($head, '/FlateDecode')) { $x = @gzuncompress($d); if ($x === false) $x = @gzinflate(substr($d, 2)); return $x === false ? '' : $x; }
    return $d;
}
function ptx_cmap(string $s): array {
    $m = []; $u = fn(string $h) => mb_convert_encoding(hex2bin(str_pad($h, (int)(ceil(strlen($h) / 4) * 4), '0', STR_PAD_LEFT)) ?: '', 'UTF-8', 'UTF-16BE');
    if (preg_match_all('/beginbfchar(.*?)endbfchar/s', $s, $bl)) foreach ($bl[1] as $b) if (preg_match_all('/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/', $b, $r, PREG_SET_ORDER)) foreach ($r as $x) $m[hexdec($x[1])] = $u($x[2]);
    if (preg_match_all('/beginbfrange(.*?)endbfrange/s', $s, $bl)) foreach ($bl[1] as $b) {
        if (preg_match_all('/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(<[0-9A-Fa-f]+>|\[[^\]]*\])/', $b, $r, PREG_SET_ORDER)) foreach ($r as $x) {
            $a = hexdec($x[1]); $z = min(hexdec($x[2]), $a + 4096);
            if ($x[3][0] === '[') { preg_match_all('/<([0-9A-Fa-f]+)>/', $x[3], $L); foreach ($L[1] as $i => $h) $m[$a + $i] = $u($h); }
            else { $base = hexdec(trim($x[3], '<>')); for ($c = $a; $c <= $z; $c++) $m[$c] = $u(dechex($base + ($c - $a))); }
        }
    }
    return $m;
}
/** Linhas de texto do PDF (todas as páginas, na ordem da página), ou '' se não der para ler. */
function ptx_texto(string $pdf): string {
    if (strncmp($pdf, '%PDF-', 5) !== 0 || strlen($pdf) > 25 * 1048576) return '';
    if (!preg_match_all('/(\d+)\s+\d+\s+obj\b(.*?)endobj/s', $pdf, $O, PREG_SET_ORDER)) return '';
    $obj = []; foreach ($O as $o) $obj[(int)$o[1]] = $o[2];
    $cm = []; $nome = []; $dbl = [];
    foreach ($obj as $id => $t) if (preg_match('~/ToUnicode\s+(\d+)\s+\d+\s+R~', $t, $m) && isset($obj[(int)$m[1]])) { $cs = ptx_stream($obj[(int)$m[1]]); $cm[$id] = ptx_cmap($cs); $dbl[$id] = (bool)preg_match('/codespacerange\s*<0000>\s*<FFFF>/', $cs); }
    $fontDicts = [];
    foreach ($obj as $t) {
        if (preg_match_all('~/Font\s*<<(.*?)>>~s', $t, $F)) foreach ($F[1] as $x) $fontDicts[] = $x;
        if (preg_match_all('~/Font\s+(\d+)\s+\d+\s+R~', $t, $F)) foreach ($F[1] as $r) if (isset($obj[(int)$r])) $fontDicts[] = $obj[(int)$r];
    }
    foreach ($fontDicts as $x) if (preg_match_all('~/([A-Za-z0-9_.+-]+)\s+(\d+)\s+\d+\s+R~', $x, $R, PREG_SET_ORDER)) foreach ($R as $r) if (!isset($nome[$r[1]]) && isset($cm[(int)$r[2]])) $nome[$r[1]] = (int)$r[2];
    $dec = function (string $hex, array $map, bool $dois): string {
        $hex = preg_replace('/\s+/', '', $hex); $o = '';
        if ($dois) foreach (str_split($hex, 4) as $c) { $v = hexdec(str_pad($c, 4, '0')); $o .= $map[$v] ?? (($v + 29) >= 32 && ($v + 29) < 127 ? chr($v + 29) : ''); }
        else foreach (str_split($hex, 2) as $c) { $v = hexdec($c); $o .= $map[$v] ?? ($v >= 32 && $v < 127 ? chr($v) : ''); }
        return $o;
    };
    $lit = function (string $s, array $map): string {
        $s = preg_replace_callback('/\\\\([0-7]{1,3}|.)/s', fn($m) => ctype_digit($m[1][0]) ? chr(octdec($m[1]) & 255) : (['n' => "\n", 'r' => "\r", 't' => "\t", 'b' => "\x08", 'f' => "\x0c"][$m[1]] ?? $m[1]), $s);
        $o = ''; foreach (str_split($s) as $ch) { $v = ord($ch); $o .= $map[$v] ?? ($v >= 32 && $v < 127 ? $ch : ''); } return $o;
    };
    $seg = []; $pagina = 0;
    foreach ($obj as $id => $t) {
        if (!str_contains($t, 'stream') || str_contains($t, '/Subtype/Image') || str_contains($t, '/Subtype /Image') || str_contains($t, '/Type/XRef')) continue;
        $c = ptx_stream($t); if ($c === '' || !str_contains($c, 'BT')) continue;
        $pagina++; $flip = (bool)preg_match('/(?<![\d.])1\s+0\s+0\s+-1\s+[-\d.]+\s+[-\d.]+\s+cm/', $c);
        preg_match_all('/\bBT\b(.*?)\bET\b/s', $c, $B, PREG_SET_ORDER);
        foreach ($B as $b) {
            $x = 0; $y = 0; $font = ''; $size = 8; $ld = 0; $dn = false;
            preg_match_all('~/([A-Za-z0-9_.+-]+)\s+([-.\d]+)\s+Tf|([-.\d]+)\s+([-.\d]+)\s+([-.\d]+)\s+([-.\d]+)\s+([-.\d]+)\s+([-.\d]+)\s+Tm|([-.\d]+)\s+([-.\d]+)\s+T[dD]|\bT\*|<([0-9A-Fa-f\s]*)>\s*Tj|\(((?:\\\\.|[^\\\\)])*)\)\s*Tj|\[((?:<[0-9A-Fa-f\s]*>|\((?:\\\\.|[^\\\\)])*\)|[-.\d\s])*)\]\s*TJ~s', $b[1], $T, PREG_SET_ORDER | PREG_UNMATCHED_AS_NULL);
            foreach ($T as $k) {
                if ($k[1] !== null) { $font = $k[1]; $size = (float)$k[2] ?: 8; continue; }
                if ($k[3] !== null) { $x = (float)$k[7]; $y = (float)$k[8]; $dn = (float)$k[6] < 0; continue; }
                if ($k[9] !== null) { $x += (float)$k[9]; $y += (float)$k[10]; $ld = (float)$k[10]; continue; }
                if ($k[0] === 'T*') { $y += $ld ?: -$size; continue; }
                $map = isset($nome[$font]) ? $cm[$nome[$font]] : []; $dois = isset($nome[$font]) && !empty($dbl[$nome[$font]]); $v = '';
                if ($k[11] !== null) $v = $dec($k[11], $map, $dois);
                elseif ($k[12] !== null) $v = $lit($k[12], $map);
                elseif ($k[13] !== null) { preg_match_all('/<([0-9A-Fa-f\s]*)>|\(((?:\\\\.|[^\\\\)])*)\)/s', $k[13], $P, PREG_SET_ORDER | PREG_UNMATCHED_AS_NULL); foreach ($P as $p) $v .= $p[1] !== null ? $dec($p[1], $map, $dois) : $lit($p[2], $map); }
                if (trim($v) !== '') $seg[] = ['p' => $pagina, 'x' => $x, 'y' => ($flip || $dn) ? $y : -$y, 't' => $v, 's' => $size];
            }
        }
    }
    if (!$seg) return '';
    $vis = []; $seg = array_values(array_filter($seg, function ($a) use (&$vis) { $k = round($a['x']) . '|' . round($a['y']) . '|' . $a['t']; if (isset($vis[$k])) return false; $vis[$k] = 1; return true; }));
    usort($seg, fn($a, $b) => [$a['p'], round($a['y'] * 2)] <=> [$b['p'], round($b['y'] * 2)] ?: $a['x'] <=> $b['x']);
    $out = []; $cur = null;
    foreach ($seg as $s) {
        $key = $s['p'] . '|' . round($s['y']);
        if ($cur === null || $cur['p'] !== $s['p'] || abs($cur['y'] - $s['y']) > 2.3) { $out[] = ['p' => $s['p'], 'y' => $s['y'], 'a' => []]; $cur = &$out[count($out) - 1]; }
        $cur['a'][] = $s; unset($cur); $cur = &$out[count($out) - 1];
    }
    unset($cur); $txt = [];
    foreach ($out as $l) { usort($l['a'], fn($a, $b) => $a['x'] <=> $b['x']); $s = ''; $fim = null; foreach ($l['a'] as $a) { if ($fim !== null) $s .= ($a['x'] - $fim > $a['s'] * 1.2) ? '  ' : (($a['x'] - $fim > 0.5) ? ' ' : ''); $s .= $a['t']; $fim = $a['x'] + mb_strlen($a['t']) * $a['s'] * 0.5; } $txt[] = $s; }
    return implode("\n", $txt);
}
