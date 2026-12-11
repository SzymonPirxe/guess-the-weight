# Guess the weight

Gracz ogląda zdjęcie przedmiotu, zgaduje jego masę i porównuje wynik z typami modeli AI.

## Jak uruchomić grę

1. Zainstaluj **Node.js 24** (*program, który uruchamia serwer gry*).
2. Otwórz terminal w folderze projektu, obok pliku `server.mjs`, i wpisz `node server.mjs`.
3. Otwórz [grę na swoim komputerze](http://127.0.0.1:4173/). Zostaw terminal otwarty na czas gry. Serwer zatrzymasz przez **Ctrl+C**.

Żeby zagrać z telefonu lub drugiego komputera w tej samej sieci Wi-Fi, uruchom serwer poleceniem `node server.mjs --lan`. Na drugim urządzeniu otwórz adres sieciowy wypisany w terminalu, np. `http://192.168.1.25:4173/`.

## Przebieg rundy

Układ ekranu określa [public/index.html](public/index.html), a style [public/game.css](public/game.css). Obsługę rundy znajdziesz w [public/game.js](public/game.js), a animację wyniku w [public/reveal.js](public/reveal.js).

| Akcja | Obsługa | Efekt |
|---|---|---|
| Otwarcie gry | `GET ./api/round` | Pobiera identyfikator rundy (`id`), nazwę przedmiotu, zdjęcie (`photoUrl`) i jego opis (`photoAlt`). |
| Check my guess | `POST ./api/guess` | Wysyła `roundId` i `grams`. Uruchamia animację wyniku na podstawie `referenceGrams` i `comparison`. Zachowuje `attemptId` do zapisu. |
| Skip animation | W przeglądarce | Pomija animację i pokazuje wynik. |
| Replay reveal | W przeglądarce | Ponownie odtwarza animację ostatniego wyniku. |
| Join the leaderboard | W przeglądarce | Otwiera formularz nicku. |
| Save score | `POST ./api/scores` | Wysyła `attemptId` i `nickname`, a po zapisie pokazuje zaktualizowany ranking. |
| Leaderboard | `GET ./api/scores` | Wyświetla Top 5 graczy z listy `scores`. |
| × (Close leaderboard) | W przeglądarce | Zamyka okno rankingu. |
| Play again | W przeglądarce | Czyści formularz i pozwala ponownie zgadywać masę tego samego przedmiotu. |

Obecna runda dotyczy masy w gramach. W kolejnych pytanie i jednostka będą zależeć od zgadywanej właściwości, np. długości w centymetrach. Rozważamy też rundę dotyczącą tarcia.
