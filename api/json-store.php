<?php
declare(strict_types=1);

/**
 * Atomic JSON file store for HostGator-style shared hosting.
 * Encode → temp file → backup last good copy → rename over the live file.
 */

function json_store_encode($data): string
{
    $encoded = json_encode($data, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE);
    if ($encoded === false) {
        throw new RuntimeException("JSON encode failed: " . json_last_error_msg());
    }
    return $encoded;
}

function json_store_decode_file(string $path): ?array
{
    if (!is_file($path)) {
        return null;
    }
    $content = file_get_contents($path);
    if ($content === false || trim($content) === "") {
        return null;
    }
    $decoded = json_decode($content, true);
    return is_array($decoded) ? $decoded : null;
}

function json_store_write(string $path, $data): void
{
    $dir = dirname($path);
    if (!is_dir($dir) && !mkdir($dir, 0775, true) && !is_dir($dir)) {
        throw new RuntimeException("Unable to create data directory");
    }

    $encoded = json_store_encode($data);
    $tmp = $path . ".tmp";
    $bak = $path . ".bak";

    $handle = fopen($tmp, "wb");
    if ($handle === false) {
        throw new RuntimeException("Unable to open temp data file");
    }

    $written = fwrite($handle, $encoded);
    if ($written === false || $written !== strlen($encoded)) {
        fclose($handle);
        @unlink($tmp);
        throw new RuntimeException("Unable to write temp data file");
    }

    fflush($handle);
    fclose($handle);

    if (is_file($path)) {
        $existing = json_store_decode_file($path);
        if ($existing !== null) {
            @copy($path, $bak);
        }
    }

    if (!@rename($tmp, $path)) {
        // Windows cannot rename over an existing file.
        if (is_file($path) && !@unlink($path)) {
            @unlink($tmp);
            throw new RuntimeException("Unable to replace data file");
        }
        if (!@rename($tmp, $path)) {
            @unlink($tmp);
            throw new RuntimeException("Unable to replace data file");
        }
    }
}

/**
 * Exclusive lock around a read-modify-write of $path.
 *
 * @template T
 * @param callable(): T $callback
 * @return T
 */
function json_store_with_lock(string $path, callable $callback)
{
    $dir = dirname($path);
    if (!is_dir($dir) && !mkdir($dir, 0775, true) && !is_dir($dir)) {
        throw new RuntimeException("Unable to create data directory");
    }

    $lockPath = $path . ".lock";
    $lock = fopen($lockPath, "c+");
    if ($lock === false) {
        throw new RuntimeException("Unable to open lock file");
    }
    if (!flock($lock, LOCK_EX)) {
        fclose($lock);
        throw new RuntimeException("Unable to lock data file");
    }

    try {
        return $callback();
    } finally {
        flock($lock, LOCK_UN);
        fclose($lock);
    }
}

function json_store_read_with_backup(string $path): ?array
{
    $decoded = json_store_decode_file($path);
    if ($decoded !== null) {
        return $decoded;
    }
    return json_store_decode_file($path . ".bak");
}
