<?php
declare(strict_types=1);

require_once __DIR__ . DIRECTORY_SEPARATOR . "json-store.php";

header("Content-Type: application/json; charset=utf-8");
header("Access-Control-Allow-Origin: *");
header("Access-Control-Allow-Methods: GET, POST, PUT, DELETE, OPTIONS");
header("Access-Control-Allow-Headers: Content-Type");

if ($_SERVER["REQUEST_METHOD"] === "OPTIONS") {
    http_response_code(204);
    exit;
}

$dataDir = dirname(__DIR__) . DIRECTORY_SEPARATOR . "data";
$dataFile = $dataDir . DIRECTORY_SEPARATOR . "songs.json";

function respond(int $code, array $payload): void
{
    http_response_code($code);
    echo json_encode($payload, JSON_UNESCAPED_UNICODE);
    exit;
}

function empty_library(): array
{
    return [
        "songs" => new stdClass(),
        "updatedAt" => gmdate("c"),
    ];
}

function normalize_library(?array $decoded): ?array
{
    if ($decoded === null) {
        return null;
    }
    if (!array_key_exists("songs", $decoded)) {
        return [
            "songs" => $decoded,
            "updatedAt" => gmdate("c"),
        ];
    }
    if (!is_array($decoded["songs"]) && !($decoded["songs"] instanceof stdClass)) {
        return null;
    }
    return $decoded;
}

function songs_as_array($songs): array
{
    if (is_array($songs)) {
        return $songs;
    }
    return [];
}

function read_library_or_fail(): array
{
    global $dataFile;
    if (!file_exists($dataFile)) {
        return empty_library();
    }

    $decoded = normalize_library(json_store_read_with_backup($dataFile));
    if ($decoded === null) {
        respond(500, ["error" => "Song library is unreadable"]);
    }
    return $decoded;
}

function write_library(array $songs): array
{
    global $dataFile;
    $payload = [
        "songs" => $songs === [] ? new stdClass() : $songs,
        "updatedAt" => gmdate("c"),
    ];
    json_store_write($dataFile, $payload);
    return $payload;
}

if (!is_dir($dataDir)) {
    mkdir($dataDir, 0775, true);
}

if (!file_exists($dataFile)) {
    try {
        json_store_write($dataFile, empty_library());
    } catch (Throwable $error) {
        respond(500, ["error" => "Unable to create song library"]);
    }
}

$method = $_SERVER["REQUEST_METHOD"];

if ($method === "GET") {
    try {
        $library = read_library_or_fail();
    } catch (Throwable $error) {
        respond(500, ["error" => "Unable to read song library"]);
    }
    $songs = songs_as_array($library["songs"] ?? []);
    $library["songs"] = $songs === [] ? new stdClass() : $songs;
    respond(200, $library);
}

$raw = file_get_contents("php://input");
$payload = json_decode($raw ?? "", true);
if (!is_array($payload)) {
    respond(400, ["error" => "Invalid JSON payload"]);
}

if ($method === "PUT") {
    $id = trim((string)($payload["id"] ?? ""));
    $song = $payload["song"] ?? null;
    if ($id === "" || !is_array($song)) {
        respond(400, ["error" => "PUT requires id and song"]);
    }

    try {
        $saved = json_store_with_lock($dataFile, function () use ($id, $song) {
            $library = read_library_or_fail();
            $songs = songs_as_array($library["songs"] ?? []);
            $songs[$id] = $song;
            return write_library($songs);
        });
    } catch (Throwable $error) {
        respond(500, ["error" => "Unable to save song"]);
    }

    respond(200, [
        "ok" => true,
        "id" => $id,
        "updatedAt" => $saved["updatedAt"],
    ]);
}

if ($method === "DELETE") {
    $id = trim((string)($payload["id"] ?? ""));
    if ($id === "") {
        respond(400, ["error" => "DELETE requires id"]);
    }

    try {
        $saved = json_store_with_lock($dataFile, function () use ($id) {
            $library = read_library_or_fail();
            $songs = songs_as_array($library["songs"] ?? []);
            unset($songs[$id]);
            return write_library($songs);
        });
    } catch (Throwable $error) {
        respond(500, ["error" => "Unable to delete song"]);
    }

    respond(200, [
        "ok" => true,
        "id" => $id,
        "updatedAt" => $saved["updatedAt"],
    ]);
}

if ($method === "POST") {
    $songs = $payload["songs"] ?? null;
    if (!is_array($songs)) {
        respond(400, ["error" => "Payload must include a songs object"]);
    }

    try {
        $saved = json_store_with_lock($dataFile, function () use ($songs) {
            return write_library($songs);
        });
    } catch (Throwable $error) {
        respond(500, ["error" => "Unable to save song library"]);
    }

    respond(200, ["ok" => true, "updatedAt" => $saved["updatedAt"]]);
}

header("Allow: GET, POST, PUT, DELETE, OPTIONS");
respond(405, ["error" => "Method not allowed"]);
