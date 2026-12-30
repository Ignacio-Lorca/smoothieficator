<?php
declare(strict_types=1);

require_once __DIR__ . DIRECTORY_SEPARATOR . "json-store.php";

header("Content-Type: application/json; charset=utf-8");
header("Access-Control-Allow-Origin: *");
header("Access-Control-Allow-Methods: GET, OPTIONS");
header("Access-Control-Allow-Headers: Content-Type");

if ($_SERVER["REQUEST_METHOD"] === "OPTIONS") {
    http_response_code(204);
    exit;
}

function respond(int $code, array $payload): void
{
    http_response_code($code);
    echo json_encode($payload, JSON_UNESCAPED_UNICODE);
    exit;
}

if ($_SERVER["REQUEST_METHOD"] !== "GET") {
    header("Allow: GET, OPTIONS");
    respond(405, ["error" => "Method not allowed"]);
}

$dataDir = dirname(__DIR__) . DIRECTORY_SEPARATOR . "data";
$nowPlayingFile = $dataDir . DIRECTORY_SEPARATOR . "now-playing.json";
$songsFile = $dataDir . DIRECTORY_SEPARATOR . "songs.json";

$nowPlaying = json_store_read_with_backup($nowPlayingFile) ?? [];
$songId = trim((string)($nowPlaying["songId"] ?? ""));
$updatedAt = (string)($nowPlaying["updatedAt"] ?? "");
if ($updatedAt === "") {
    $updatedAt = gmdate("c");
}

if ($songId === "") {
    respond(200, [
        "title" => "",
        "artist" => "",
        "updatedAt" => $updatedAt,
    ]);
}

$songsPayload = [];
$decodedSongs = json_store_read_with_backup($songsFile);
if (is_array($decodedSongs)) {
    if (isset($decodedSongs["songs"]) && is_array($decodedSongs["songs"])) {
        $songsPayload = $decodedSongs["songs"];
    } else {
        $songsPayload = $decodedSongs;
    }
}

$match = null;
if (isset($songsPayload[$songId]) && is_array($songsPayload[$songId])) {
    $match = $songsPayload[$songId];
} else {
    foreach ($songsPayload as $id => $song) {
        if (!is_array($song)) {
            continue;
        }
        $syncId = (string)($song["syncId"] ?? "");
        if ($syncId !== "" && $syncId === $songId) {
            $match = $song;
            break;
        }
        if ((string)$id === $songId) {
            $match = $song;
            break;
        }
    }
}

if ($match === null) {
    respond(200, [
        "title" => "",
        "artist" => "",
        "updatedAt" => $updatedAt,
    ]);
}

respond(200, [
    "title" => trim((string)($match["title"] ?? "")),
    "artist" => trim((string)($match["artist"] ?? "")),
    "updatedAt" => $updatedAt,
]);
