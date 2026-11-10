using System.Data;
using System.Security.Cryptography;
using Cheslax.Application.Abstractions;
using Cheslax.Application.Common;
using Cheslax.Application.Play;
using Cheslax.Domain;
using Cheslax.GameEngine.Caro;
using Cheslax.GameEngine.Chess;
using Cheslax.GameEngine.OAnQuan;
using Cheslax.GameEngine.CoTuong;
using Cheslax.GameEngine.CoGanh;
using Cheslax.Infrastructure.Identity;
using Cheslax.Infrastructure.Persistence;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace Cheslax.Infrastructure.Play;

public sealed class PlayService(
    CheslaxDbContext db,
    IClock clock,
    IPlayNotifier notifier,
    IAIOpponentService ai,
    IRatingService ratings,
    UserManager<User> users,
    IOptions<MatchmakingOptions> options) : IPlayService
{
    private static readonly char[] RoomAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789".ToCharArray();
    private static readonly SemaphoreSlim CompletionGate = new(1, 1);
    private readonly MatchmakingOptions _options = options.Value;

    public async Task<RoomPublicDto> CreateCasualRoomAsync(string userId, CreateCasualRoomRequest request, CancellationToken cancellationToken)
    {
        var user = await RequireUser(userId, cancellationToken);
        await EnsureNotBusy(userId, cancellationToken);
        var game = GameTypeIds.Parse(request.GameId);
        var timeControl = TimeControl.Parse(request.TimeControl);
        var now = clock.UtcNow;
        var room = new GameRoom
        {
            Id = Guid.NewGuid(),
            Code = await UniqueCode(cancellationToken),
            GameType = game,
            Mode = MatchMode.Casual,
            Status = MatchStatus.Waiting,
            TimeControlId = timeControl.Id,
            Rated = false,
            HostUserId = user.Id,
            CreatedAt = now,
            LastActivityAt = now,
            StateJson = PlayJson.Serialize(CreateInitialState(game, timeControl, now)),
        };
        var side = PickHostSide(game, request.ColorPref);
        room.Seats.Add(MakeSeat(room.Id, user.Id, 1, side, now));
        db.GameRooms.Add(room);
        await db.SaveChangesAsync(cancellationToken);
        return await ToPublic(room.Code, user.Id, cancellationToken);
    }

    public async Task<RoomPublicDto> JoinRoomAsync(string userId, string code, CancellationToken cancellationToken)
    {
        var user = await RequireUser(userId, cancellationToken);
        var room = await LoadRoom(code, cancellationToken);
        var existing = room.Seats.FirstOrDefault(seat => seat.UserId == userId);
        if (existing is not null)
        {
            var presenceChanged = !existing.Connected || existing.LastDisconnectedAt is not null;
            if (presenceChanged)
            {
                existing.Connected = true;
                existing.LastDisconnectedAt = null;
                RefreshDisconnectDeadline(room);
                room.LastActivityAt = clock.UtcNow;
                await SaveChangesIgnoringConcurrencyAsync(cancellationToken);
                await notifier.RoomUpdatedAsync(room.Code, SeatIds(room), cancellationToken);
            }

            return await ToPublic(room.Code, userId, cancellationToken);
        }

        if (room.Status is MatchStatus.Finished or MatchStatus.Abandoned)
        {
            throw new CheslaxException("ROOM_ENDED", "Phòng đã kết thúc.", 409);
        }

        if (room.Seats.Count >= 2)
        {
            throw new CheslaxException("ROOM_FULL", "Phòng đã đủ người.", 409);
        }

        await EnsureNotBusy(userId, cancellationToken);
        var now = clock.UtcNow;
        var host = room.Seats.Single();
        var seatNumber = room.Seats.Any(item => item.SeatNumber == 1) ? 2 : 1;
        var guestSeat = MakeSeat(room.Id, user.Id, seatNumber, OtherSide(room.GameType, host.Side), now);
        room.Seats.Add(guestSeat);
        db.GameRoomSeats.Add(guestSeat);
        db.Entry(guestSeat).State = EntityState.Added;
        foreach (var item in room.Seats)
        {
            item.Ready = false;
        }

        room.LastActivityAt = now;
        await db.SaveChangesAsync(cancellationToken);
        await notifier.RoomUpdatedAsync(room.Code, SeatIds(room), cancellationToken);
        return await ToPublic(room.Code, userId, cancellationToken);
    }

    public Task<RoomPublicDto> GetRoomAsync(string userId, string code, CancellationToken cancellationToken) =>
        ToPublic(code, userId, cancellationToken);

    public async Task<RoomPublicDto?> GetActiveRoomAsync(string userId, CancellationToken cancellationToken)
    {
        var code = await db.GameRoomSeats
            .AsNoTracking()
            .Where(seat => seat.UserId == userId && seat.Room != null &&
                           (seat.Room.Status == MatchStatus.Waiting || seat.Room.Status == MatchStatus.Playing))
            .OrderByDescending(seat => seat.Room!.LastActivityAt)
            .Select(seat => seat.Room!.Code)
            .FirstOrDefaultAsync(cancellationToken);
        return code is null ? null : await ToPublic(code, userId, cancellationToken);
    }

    public async Task ReleaseIdleBusyAsync(string userId, CancellationToken cancellationToken)
    {
        var now = clock.UtcNow;
        var tickets = await db.MatchmakingTickets
            .Where(ticket => ticket.UserId == userId && ticket.Status == MatchmakingTicketStatus.Queued)
            .ToListAsync(cancellationToken);
        foreach (var ticket in tickets)
        {
            ticket.Status = MatchmakingTicketStatus.Cancelled;
            ticket.ResolvedAt = now;
        }

        var seats = await db.GameRoomSeats
            .Include(seat => seat.Room)
                .ThenInclude(room => room!.Seats)
            .Where(seat => seat.UserId == userId && seat.Room != null && seat.Room.Status == MatchStatus.Waiting)
            .ToListAsync(cancellationToken);
        var roomsToNotify = new List<GameRoom>();
        foreach (var seat in seats)
        {
            var room = seat.Room!;
            db.GameRoomSeats.Remove(seat);
            room.Seats.Remove(seat);
            foreach (var remaining in room.Seats)
            {
                remaining.Ready = false;
            }

            if (room.Seats.Count == 0)
            {
                room.Status = MatchStatus.Abandoned;
            }

            room.LastActivityAt = now;
            roomsToNotify.Add(room);
        }

        if (tickets.Count > 0 || seats.Count > 0)
        {
            await db.SaveChangesAsync(cancellationToken);
        }

        foreach (var room in roomsToNotify.DistinctBy(item => item.Id))
        {
            await notifier.RoomUpdatedAsync(room.Code, SeatIds(room), cancellationToken);
        }
    }

    public async Task LeaveRoomAsync(string userId, string code, CancellationToken cancellationToken)
    {
        var room = await LoadRoom(code, cancellationToken);
        var seat = room.Seats.FirstOrDefault(item => item.UserId == userId);
        if (seat is null)
        {
            if (room.Status is MatchStatus.Finished or MatchStatus.Abandoned)
            {
                return;
            }

            throw new CheslaxException("UNAUTHORIZED", "Bạn không thuộc phòng này.", 403);
        }

        if (room.Status is MatchStatus.Waiting or MatchStatus.Finished)
        {
            db.GameRoomSeats.Remove(seat);
            room.Seats.Remove(seat);
            foreach (var remaining in room.Seats)
            {
                remaining.Ready = false;
            }

            if (room.Seats.Count == 0)
            {
                room.Status = MatchStatus.Abandoned;
            }

            room.LastActivityAt = clock.UtcNow;
            await db.SaveChangesAsync(cancellationToken);
            await notifier.RoomUpdatedAsync(room.Code, SeatIds(room), cancellationToken);
            return;
        }

        if (room.Status == MatchStatus.Playing)
        {
            await ForfeitPlayingAsync(room, seat, ResultReason.Resignation, "Đối thủ đã rời phòng", cancellationToken);
            await notifier.RoomUpdatedAsync(room.Code, SeatIds(room), cancellationToken);
        }
    }

    public async Task SetConnectedAsync(string userId, string? connectionId, bool connected, CancellationToken cancellationToken)
    {
        var seats = await db.GameRoomSeats
            .Include(seat => seat.Room)
                .ThenInclude(room => room!.Seats)
            .Where(seat => seat.UserId == userId && seat.Room != null &&
                           (seat.Room.Status == MatchStatus.Waiting || seat.Room.Status == MatchStatus.Playing))
            .ToListAsync(cancellationToken);
        var roomsToNotify = new List<GameRoom>();
        foreach (var seat in seats)
        {
            if (SystemBotUser.IsBotId(seat.UserId))
            {
                seat.Connected = true;
                seat.LastDisconnectedAt = null;
                continue;
            }

            if (connected)
            {
                var alreadyPresent = seat.Connected
                    && seat.LastDisconnectedAt is null
                    && (string.IsNullOrEmpty(connectionId) || seat.ConnectionId == connectionId);
                seat.Connected = true;
                seat.LastDisconnectedAt = null;
                if (!string.IsNullOrEmpty(connectionId))
                {
                    seat.ConnectionId = connectionId;
                }

                if (alreadyPresent)
                {
                    continue;
                }
            }
            else if (seat.Connected)
            {
                if (!string.IsNullOrEmpty(connectionId)
                    && !string.IsNullOrEmpty(seat.ConnectionId)
                    && seat.ConnectionId != connectionId)
                {
                    continue;
                }

                seat.Connected = false;
                seat.LastDisconnectedAt = clock.UtcNow;
                seat.ConnectionId = null;
            }
            else
            {
                continue;
            }

            if (seat.Room is null) continue;
            RefreshDisconnectDeadline(seat.Room);
            roomsToNotify.Add(seat.Room);
        }

        var tickets = await db.MatchmakingTickets
            .Where(ticket => ticket.UserId == userId && ticket.Status == MatchmakingTicketStatus.Queued)
            .ToListAsync(cancellationToken);
        foreach (var ticket in tickets)
        {
            ticket.ConnectionId = connected ? connectionId : ticket.ConnectionId;
        }

        if (roomsToNotify.Count > 0 || tickets.Count > 0)
        {
            await SaveChangesIgnoringConcurrencyAsync(cancellationToken);
        }

        foreach (var room in roomsToNotify.DistinctBy(item => item.Id))
        {
            await notifier.RoomUpdatedAsync(room.Code, SeatIds(room), cancellationToken);
        }
    }

    public async Task<RoomPublicDto> ChessMoveAsync(string userId, string code, ChessMoveRequest request, CancellationToken cancellationToken)
    {
        var room = await LoadRoom(code, cancellationToken);
        var match = await RequirePlaying(room, cancellationToken);
        var seat = RequireSeat(room, userId);
        if (request.Version != room.Version)
        {
            throw new CheslaxException("STALE_STATE", "Trạng thái đã cũ, đang đồng bộ lại.", 409);
        }

        SyncClocks(room, match);
        var state = PlayJson.Parse(room.StateJson);
        var position = new ChessPosition(state.ChessFen ?? ChessPosition.StartingFen);
        if (seat.Side.Length == 0 || seat.Side[0] != position.Turn)
        {
            throw new CheslaxException("NOT_YOUR_TURN", "Không phải lượt của bạn.", 409);
        }

        if (!position.TryMove(request.From, request.To, ParsePromotion(request.Promotion), out var applied) || applied is null)
        {
            throw new CheslaxException("ILLEGAL_MOVE", "Nước đi không hợp lệ.", 400);
        }

        state.ChessFen = applied.Position.Fen;
        state.ChessHistory = applied.Position.History;
        state.LastFrom = applied.From;
        state.LastTo = applied.To;
        ApplyClockIncrement(state, seat.Side);
        state.ClockRunning = applied.Position.Turn.ToString();
        state.ClockUpdatedAt = clock.UtcNow;
        room.StateJson = PlayJson.Serialize(state);
        room.Version += 1;
        room.LastActivityAt = clock.UtcNow;
        db.MatchMoves.Add(new MatchMove
        {
            Id = Guid.NewGuid(),
            MatchId = match.Id,
            Sequence = match.Moves.Count + 1,
            PlayerUserId = userId,
            Payload = $"{applied.From}{applied.To}{applied.Promotion}",
            ClockMsRemaining = seat.Side == "w" ? state.WhiteMs : state.BlackMs,
            PlayedAt = clock.UtcNow,
        });
        if (applied.Position.IsGameOver)
        {
            FinishFromChess(room, match, applied.Position);
        }
        else
        {
            await ApplyAiTurnIfNeeded(room, match, cancellationToken);
        }

        await CommitMatchAsync(room, match, cancellationToken);
        await notifier.RoomUpdatedAsync(room.Code, SeatIds(room), cancellationToken);
        return await ToPublic(room.Code, userId, cancellationToken);
    }

    public async Task<RoomPublicDto> OAnQuanMoveAsync(string userId, string code, OAnQuanMoveRequest request, CancellationToken cancellationToken)
    {
        var room = await LoadRoom(code, cancellationToken);
        var match = await RequirePlaying(room, cancellationToken);
        var seat = RequireSeat(room, userId);
        if (request.Version != room.Version)
        {
            throw new CheslaxException("STALE_STATE", "Trạng thái đã cũ, đang đồng bộ lại.", 409);
        }

        if (!int.TryParse(seat.Side, out var playerId))
        {
            throw new CheslaxException("UNAUTHORIZED", "Ghế chơi không hợp lệ.", 403);
        }

        var direction = request.Direction is "cw" or "clockwise"
            ? OAnQuanDirection.Clockwise
            : request.Direction is "ccw" or "counterclockwise"
                ? OAnQuanDirection.CounterClockwise
                : throw new CheslaxException("INVALID", "Hướng rải không hợp lệ.", 400);
        var state = PlayJson.Parse(room.StateJson);
        var board = state.OAnQuan ?? OAnQuanRules.CreateInitialState();
        try
        {
            var applied = OAnQuanRules.ApplyMoveForPlayer(board, request.Pit, direction, playerId);
            state.OAnQuan = applied.State;
            state.OAnQuanHistory.Add(applied.Description);
            state.LastPit = request.Pit;
            state.LastDirection = request.Direction;
            state.LastEvents = OAnQuanPublicMapper.ToPublicEvents(applied.Events);
            room.StateJson = PlayJson.Serialize(state);
            room.Version += 1;
            room.LastActivityAt = clock.UtcNow;
            db.MatchMoves.Add(new MatchMove
            {
                Id = Guid.NewGuid(),
                MatchId = match.Id,
                Sequence = match.Moves.Count + 1,
                PlayerUserId = userId,
                Payload = $"{request.Pit}:{request.Direction}",
                PlayedAt = clock.UtcNow,
            });
            if (applied.State.Status == "ended")
            {
                FinishFromOAnQuan(room, match, applied.State);
            }
            else
            {
                await ApplyAiTurnIfNeeded(room, match, cancellationToken);
            }
        }
        catch (InvalidOperationException ex)
        {
            throw new CheslaxException("ILLEGAL_MOVE", ex.Message, 400);
        }

        await CommitMatchAsync(room, match, cancellationToken);
        await notifier.RoomUpdatedAsync(room.Code, SeatIds(room), cancellationToken);
        return await ToPublic(room.Code, userId, cancellationToken);
    }

    public async Task<RoomPublicDto> CaroMoveAsync(string userId, string code, CaroMoveRequest request, CancellationToken cancellationToken)
    {
        var room = await LoadRoom(code, cancellationToken);
        var match = await RequirePlaying(room, cancellationToken);
        var seat = RequireSeat(room, userId);
        if (request.Version != room.Version)
        {
            throw new CheslaxException("STALE_STATE", "Trạng thái đã cũ, đang đồng bộ lại.", 409);
        }

        if (room.GameType != GameType.Caro)
        {
            throw new CheslaxException("INVALID", "Phòng này không phải ván caro.", 400);
        }

        var player = CaroRules.PlayerOf(seat.Side);
        var state = PlayJson.Parse(room.StateJson);
        var board = state.Caro ?? CaroRules.CreateInitial();
        CaroRules.Normalize(board);
        try
        {
            var applied = CaroRules.Place(board, request.Index, player);
            state.Caro = applied;
            state.CaroHistory.Add(CaroRules.Describe(applied, player, request.Index));
            room.StateJson = PlayJson.Serialize(state);
            room.Version += 1;
            room.LastActivityAt = clock.UtcNow;
            db.MatchMoves.Add(new MatchMove
            {
                Id = Guid.NewGuid(),
                MatchId = match.Id,
                Sequence = match.Moves.Count + 1,
                PlayerUserId = userId,
                Payload = request.Index.ToString(),
                PlayedAt = clock.UtcNow,
            });
            if (applied.Status == "ended")
            {
                FinishFromCaro(room, match, applied);
            }
            else
            {
                await ApplyAiTurnIfNeeded(room, match, cancellationToken);
            }
        }
        catch (InvalidOperationException ex)
        {
            throw new CheslaxException("ILLEGAL_MOVE", ex.Message, 400);
        }

        await CommitMatchAsync(room, match, cancellationToken);
        await notifier.RoomUpdatedAsync(room.Code, SeatIds(room), cancellationToken);
        return await ToPublic(room.Code, userId, cancellationToken);
    }

    public async Task<RoomPublicDto> CoTuongMoveAsync(string userId, string code, CoTuongMoveRequest request, CancellationToken cancellationToken)
    {
        var room = await LoadRoom(code, cancellationToken);
        var match = await RequirePlaying(room, cancellationToken);
        var seat = RequireSeat(room, userId);
        if (request.Version != room.Version)
        {
            throw new CheslaxException("STALE_STATE", "Trạng thái đã cũ, đang đồng bộ lại.", 409);
        }

        if (room.GameType != GameType.CoTuong)
        {
            throw new CheslaxException("INVALID", "Phòng này không phải ván cờ tướng.", 400);
        }

        var state = PlayJson.Parse(room.StateJson);
        var position = RestoreCoTuong(state);
        if (seat.Side.Length == 0 || seat.Side[0] != position.Turn)
        {
            throw new CheslaxException("NOT_YOUR_TURN", "Không phải lượt của bạn.", 409);
        }

        if (!position.TryMove(request.From, request.To, out var applied) || applied is null)
        {
            throw new CheslaxException("ILLEGAL_MOVE", "Nước đi không hợp lệ.", 400);
        }

        PersistCoTuong(state, applied);
        room.StateJson = PlayJson.Serialize(state);
        room.Version += 1;
        room.LastActivityAt = clock.UtcNow;
        db.MatchMoves.Add(new MatchMove
        {
            Id = Guid.NewGuid(),
            MatchId = match.Id,
            Sequence = match.Moves.Count + 1,
            PlayerUserId = userId,
            Payload = $"{applied.From}{applied.To}",
            PlayedAt = clock.UtcNow,
        });
        if (applied.Position.IsGameOver)
        {
            FinishFromCoTuong(room, match, applied.Position);
        }
        else
        {
            await ApplyAiTurnIfNeeded(room, match, cancellationToken);
        }

        await CommitMatchAsync(room, match, cancellationToken);
        await notifier.RoomUpdatedAsync(room.Code, SeatIds(room), cancellationToken);
        return await ToPublic(room.Code, userId, cancellationToken);
    }

    public async Task<RoomPublicDto> CoGanhMoveAsync(string userId, string code, CoGanhMoveRequest request, CancellationToken cancellationToken)
    {
        var room = await LoadRoom(code, cancellationToken);
        var match = await RequirePlaying(room, cancellationToken);
        var seat = RequireSeat(room, userId);
        if (request.Version != room.Version)
        {
            throw new CheslaxException("STALE_STATE", "Trạng thái đã cũ, đang đồng bộ lại.", 409);
        }

        if (room.GameType != GameType.CoGanh)
        {
            throw new CheslaxException("INVALID", "Phòng này không phải ván cờ gánh.", 400);
        }

        var state = PlayJson.Parse(room.StateJson);
        var board = state.CoGanh ?? CoGanhRules.CreateInitial();
        if (CoGanhRules.PlayerOf(seat.Side) != board.Turn)
        {
            throw new CheslaxException("NOT_YOUR_TURN", "Không phải lượt của bạn.", 409);
        }

        try
        {
            if (!CoGanhRules.TryMove(board, request.From, request.To, out var applied) || applied is null)
            {
                throw new CheslaxException("ILLEGAL_MOVE", "Nước đi không hợp lệ.", 400);
            }

            state.CoGanh = applied.State;
            room.StateJson = PlayJson.Serialize(state);
            room.Version += 1;
            room.LastActivityAt = clock.UtcNow;
            db.MatchMoves.Add(new MatchMove
            {
                Id = Guid.NewGuid(),
                MatchId = match.Id,
                Sequence = match.Moves.Count + 1,
                PlayerUserId = userId,
                Payload = $"{applied.From}-{applied.To}",
                PlayedAt = clock.UtcNow,
            });
            if (applied.State.Status == "ended")
            {
                FinishFromCoGanh(room, match, applied.State);
            }
            else
            {
                await ApplyAiTurnIfNeeded(room, match, cancellationToken);
            }
        }
        catch (InvalidOperationException ex)
        {
            throw new CheslaxException("ILLEGAL_MOVE", ex.Message, 400);
        }

        await CommitMatchAsync(room, match, cancellationToken);
        await notifier.RoomUpdatedAsync(room.Code, SeatIds(room), cancellationToken);
        return await ToPublic(room.Code, userId, cancellationToken);
    }

    public async Task<RoomPublicDto> ResignAsync(string userId, string code, CancellationToken cancellationToken)
    {
        var room = await LoadRoom(code, cancellationToken);
        var match = await RequirePlaying(room, cancellationToken);
        var seat = RequireSeat(room, userId);
        var winner = OtherSide(room.GameType, seat.Side);
        await CompleteAsync(room, match, OutcomeForWinner(match, winner), ResultReason.Resignation, "Đối thủ đã đầu hàng", rate: room.Rated, cancellationToken);
        await notifier.RoomUpdatedAsync(room.Code, SeatIds(room), cancellationToken);
        return await ToPublic(room.Code, userId, cancellationToken);
    }

    public async Task<RoomPublicDto> SetReadyAsync(string userId, string code, bool ready, CancellationToken cancellationToken)
    {
        var room = await LoadRoom(code, cancellationToken);
        var seat = RequireSeat(room, userId);
        if (room.Status == MatchStatus.Playing)
        {
            throw new CheslaxException("ALREADY_STARTED", "Ván đang diễn ra.", 409);
        }

        if (room.Status is MatchStatus.Abandoned)
        {
            throw new CheslaxException("ROOM_ENDED", "Phòng đã kết thúc.", 409);
        }

        if (room.Status is not (MatchStatus.Waiting or MatchStatus.Finished))
        {
            throw new CheslaxException("ROOM_ENDED", "Không sẵn sàng được lúc này.", 409);
        }

        if (room.Seats.Count < 2)
        {
            throw new CheslaxException("WAITING_FOR_OPPONENT", "Chờ đối thủ vào phòng rồi hãy sẵn sàng.", 409);
        }

        seat.Ready = ready;
        room.LastActivityAt = clock.UtcNow;
        await db.SaveChangesAsync(cancellationToken);
        if (ready)
        {
            await TryStartIfReady(room, cancellationToken);
        }

        await notifier.RoomUpdatedAsync(room.Code, SeatIds(room), cancellationToken);
        return await ToPublic(room.Code, userId, cancellationToken);
    }

    public async Task TickAsync(CancellationToken cancellationToken)
    {
        var now = clock.UtcNow;
        var rooms = await db.GameRooms
            .Include(room => room.Seats)
            .Include(room => room.Matches)
            .Where(room => room.Status == MatchStatus.Playing)
            .ToListAsync(cancellationToken);
        foreach (var room in rooms)
        {
            var match = room.Matches.FirstOrDefault(item => item.Id == room.CurrentMatchId);
            if (match is null || match.Status != MatchStatus.Playing) continue;
            var changed = SyncClocks(room, match);
            if (match.Status == MatchStatus.Finished)
            {
                await CommitMatchAsync(room, match, cancellationToken);
                changed = true;
            }
            else if (await TryFinishExpiredDisconnectsAsync(room, match, now, cancellationToken))
            {
                await CommitMatchAsync(room, match, cancellationToken);
                changed = true;
            }
            else if (changed)
            {
                await db.SaveChangesAsync(cancellationToken);
            }

            if (changed)
            {
                await notifier.RoomUpdatedAsync(room.Code, SeatIds(room), cancellationToken);
            }
        }
    }

    public async Task<RoomPublicDto> CreateRankedMatchAsync(string player1Id, string player2Id, string gameId, int rating1, int rating2, CancellationToken cancellationToken)
    {
        var player1 = await RequireUser(player1Id, cancellationToken);
        var player2 = await RequireUser(player2Id, cancellationToken);
        var game = GameTypeIds.Parse(gameId);
        var now = clock.UtcNow;
        var timeControl = RankedTimeControl(game);
        var room = new GameRoom
        {
            Id = Guid.NewGuid(),
            Code = await UniqueCode(cancellationToken),
            GameType = game,
            Mode = MatchMode.Ranked,
            Status = MatchStatus.Waiting,
            TimeControlId = timeControl.Id,
            Rated = true,
            HostUserId = player1.Id,
            CreatedAt = now,
            LastActivityAt = now,
            StateJson = PlayJson.Serialize(CreateInitialState(game, timeControl, now)),
        };
        var hostSide = PickHostSide(game, "random");
        room.Seats.Add(MakeSeat(room.Id, player1.Id, 1, hostSide, now));
        room.Seats.Add(MakeSeat(room.Id, player2.Id, 2, OtherSide(game, hostSide), now));
        db.GameRooms.Add(room);
        var match = await StartMatch(room, cancellationToken, rating1, rating2);
        await CommitMatchAsync(room, match, cancellationToken);
        return await ToPublic(room.Code, player1.Id, cancellationToken);
    }

    public async Task<RoomPublicDto> CreateRankedAiMatchAsync(string userId, string gameId, int playerRating, CancellationToken cancellationToken)
    {
        var player = await RequireUser(userId, cancellationToken);
        if (player.IsGuest || player.IsBot)
        {
            throw new CheslaxException("LOGIN_REQUIRED", "Chế độ xếp hạng cần tài khoản đã đăng nhập.", 401);
        }

        await EnsureNotBusy(userId, cancellationToken);
        var bot = await SystemBotUser.EnsureAsync(users, cancellationToken);
        var game = GameTypeIds.Parse(gameId);
        var plan = ai.Plan(game, playerRating);
        var now = clock.UtcNow;
        var timeControl = RankedTimeControl(game);
        var room = new GameRoom
        {
            Id = Guid.NewGuid(),
            Code = await UniqueCode(cancellationToken),
            GameType = game,
            Mode = MatchMode.Ranked,
            Status = MatchStatus.Waiting,
            TimeControlId = timeControl.Id,
            Rated = true,
            HostUserId = player.Id,
            CreatedAt = now,
            LastActivityAt = now,
            StateJson = PlayJson.Serialize(CreateInitialState(game, timeControl, now)),
        };
        var hostSide = game switch
        {
            GameType.OAnQuan => RandomNumberGenerator.GetInt32(0, 2) == 0 ? "0" : "1",
            GameType.Caro => RandomNumberGenerator.GetInt32(0, 2) == 0 ? "x" : "o",
            GameType.CoGanh => RandomNumberGenerator.GetInt32(0, 2) == 0 ? "red" : "blue",
            _ => PickHostSide(game, "random"),
        };
        room.Seats.Add(MakeSeat(room.Id, player.Id, 1, hostSide, now));
        var botSeat = MakeSeat(room.Id, bot.Id, 2, OtherSide(game, hostSide), now);
        botSeat.Connected = true;
        room.Seats.Add(botSeat);
        db.GameRooms.Add(room);
        var match = await StartMatch(room, cancellationToken, playerRating, plan.OpponentRating, configure =>
        {
            configure.OpponentType = OpponentType.Ai;
            configure.AiDifficulty = plan.DifficultyId;
            configure.AiDifficultyLabel = plan.DifficultyLabel;
            configure.AiRatingPolicy = plan.RatingPolicy;
        });
        await ApplyAiTurnIfNeeded(room, match, cancellationToken);
        await CommitMatchAsync(room, match, cancellationToken);
        return await ToPublic(room.Code, player.Id, cancellationToken);
    }

    private async Task<GameMatch> StartMatch(
        GameRoom room,
        CancellationToken cancellationToken,
        int? rating1 = null,
        int? rating2 = null,
        Action<GameMatch>? configure = null)
    {
        var ordered = room.Seats.OrderBy(seat => seat.SeatNumber).ToList();
        var p1 = ordered[0];
        var p2 = ordered[1];
        var now = clock.UtcNow;
        rating1 ??= await RatingOf(p1.UserId, room.GameType, cancellationToken);
        rating2 ??= await RatingOf(p2.UserId, room.GameType, cancellationToken);
        var match = new GameMatch
        {
            Id = Guid.NewGuid(),
            RoomId = room.Id,
            GameType = room.GameType,
            Mode = room.Mode,
            Status = MatchStatus.Playing,
            Rated = room.Rated,
            TimeControlId = room.TimeControlId,
            Player1UserId = p1.UserId,
            Player2UserId = p2.UserId,
            Player1Side = p1.Side,
            Player2Side = p2.Side,
            Player1RatingBefore = rating1.Value,
            Player2RatingBefore = rating2.Value,
            CreatedAt = now,
            StartedAt = now,
        };
        configure?.Invoke(match);
        db.GameMatches.Add(match);
        room.Matches.Add(match);
        db.Entry(match).State = EntityState.Added;
        room.Status = MatchStatus.Playing;
        room.LastActivityAt = now;
        foreach (var seat in room.Seats)
        {
            seat.Ready = false;
        }
        foreach (var seat in new[] { p1, p2 })
        {
            if (SystemBotUser.IsBotId(seat.UserId))
            {
                continue;
            }

            db.ActiveMatchLocks.Add(new ActiveMatchLock
            {
                UserId = seat.UserId,
                MatchId = match.Id,
                RoomId = room.Id,
                GameType = room.GameType,
                Mode = room.Mode,
                CreatedAt = now,
            });
        }
        var state = PlayJson.Parse(room.StateJson);
        if (state.WhiteMs > 0 || state.BlackMs > 0)
        {
            state.ClockRunning = room.GameType == GameType.Chess ? "w" : null;
            state.ClockUpdatedAt = now;
            room.StateJson = PlayJson.Serialize(state);
        }

        await db.SaveChangesAsync(cancellationToken);
        room.CurrentMatchId = match.Id;
        return match;
    }

    private void FinishFromChess(GameRoom room, GameMatch match, ChessPosition position)
    {
        if (position.IsCheckmate)
        {
            var winner = position.Turn == 'w' ? "b" : "w";
            CompleteInMemory(room, match, OutcomeForWinner(match, winner), ResultReason.Checkmate, "Chiếu hết", room.Rated);
            return;
        }

        var reason = position.Status switch
        {
            "stalemate" => ResultReason.Stalemate,
            "draw-insufficient" => ResultReason.InsufficientMaterial,
            "draw-threefold" => ResultReason.ThreefoldRepetition,
            "draw-fifty" => ResultReason.FiftyMoveRule,
            _ => ResultReason.AgreedDraw,
        };
        CompleteInMemory(room, match, MatchOutcome.Draw, reason, "Hòa cờ", room.Rated);
    }

    private void FinishFromOAnQuan(GameRoom room, GameMatch match, OAnQuanState state)
    {
        if (state.Winner == "draw" || state.Winner is null)
        {
            CompleteInMemory(room, match, MatchOutcome.Draw, ResultReason.OAnQuanScore, "Hòa điểm", room.Rated);
            return;
        }

        var reason = state.EndReason == OAnQuanEndReason.CannotResupply ? ResultReason.CannotResupply : ResultReason.OAnQuanScore;
        CompleteInMemory(room, match, OutcomeForWinner(match, state.Winner), reason, "Ván ô ăn quan kết thúc", room.Rated);
    }

    private void FinishFromCaro(GameRoom room, GameMatch match, CaroState state)
    {
        if (state.Winner is null or "draw")
        {
            CompleteInMemory(room, match, MatchOutcome.Draw, ResultReason.CaroBoardFull, "Hòa vì hết ô", room.Rated);
            return;
        }

        CompleteInMemory(room, match, OutcomeForWinner(match, state.Winner), ResultReason.CaroFive, "Năm quân không bị chặn hai đầu", room.Rated);
    }

    private void FinishFromCoTuong(GameRoom room, GameMatch match, CoTuongPosition position)
    {
        if (position.IsThreefold)
        {
            CompleteInMemory(room, match, MatchOutcome.Draw, ResultReason.ThreefoldRepetition, "Hòa vì lặp thế cờ", room.Rated);
            return;
        }

        var winner = position.Turn == 'r' ? "b" : "r";
        if (position.IsCheckmate)
        {
            CompleteInMemory(room, match, OutcomeForWinner(match, winner), ResultReason.Checkmate, "Chiếu hết", room.Rated);
            return;
        }

        CompleteInMemory(room, match, OutcomeForWinner(match, winner), ResultReason.CoTuongStalemate, "Đối phương hết nước đi", room.Rated);
    }

    private void FinishFromCoGanh(GameRoom room, GameMatch match, CoGanhState state)
    {
        if (state.Winner is null)
        {
            return;
        }

        CompleteInMemory(room, match, OutcomeForWinner(match, state.Winner), ResultReason.CoGanhCapture, "Chiếm toàn bộ quân đối phương", room.Rated);
    }

    private async Task CompleteAsync(
        GameRoom room,
        GameMatch match,
        MatchOutcome outcome,
        ResultReason reason,
        string label,
        bool rate,
        CancellationToken cancellationToken)
    {
        CompleteInMemory(room, match, outcome, reason, label, rate);
        await CommitMatchAsync(room, match, cancellationToken);
    }

    private async Task CommitMatchAsync(GameRoom room, GameMatch match, CancellationToken cancellationToken)
    {
        var protectRatings = match.Status is MatchStatus.Finished or MatchStatus.Abandoned && match.Rated;
        if (protectRatings)
        {
            await CompletionGate.WaitAsync(cancellationToken);
        }

        try
        {
            if (protectRatings)
            {
                await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.Serializable, cancellationToken);
                await FinalizeRatings(room, match, cancellationToken);
                await db.SaveChangesAsync(cancellationToken);
                await tx.CommitAsync(cancellationToken);
                return;
            }

            if (match.Status is MatchStatus.Finished or MatchStatus.Abandoned)
            {
                await FinalizeRatings(room, match, cancellationToken);
            }

            await db.SaveChangesAsync(cancellationToken);
        }
        finally
        {
            if (protectRatings)
            {
                CompletionGate.Release();
            }
        }
    }

    private async Task FinalizeRatings(GameRoom room, GameMatch match, CancellationToken cancellationToken)
    {
        await ratings.ApplyIfNeededAsync(match, cancellationToken);
        var locks = db.ActiveMatchLocks.Local.Where(item => item.MatchId == match.Id).ToList();
        if (locks.Count == 0)
        {
            locks = await db.ActiveMatchLocks.Where(item => item.MatchId == match.Id).ToListAsync(cancellationToken);
        }

        db.ActiveMatchLocks.RemoveRange(locks);
        _ = room;
    }

    private void CompleteInMemory(GameRoom room, GameMatch match, MatchOutcome outcome, ResultReason reason, string label, bool rate)
    {
        if (match.Status is MatchStatus.Finished or MatchStatus.Abandoned)
        {
            return;
        }

        match.Status = MatchStatus.Finished;
        match.Outcome = outcome;
        match.ResultReason = reason;
        match.FinishedAt = clock.UtcNow;
        match.StateSnapshot = label;
        room.Status = MatchStatus.Finished;
        room.DisconnectDeadline = null;
        foreach (var seat in room.Seats)
        {
            seat.Ready = false;
        }
        var state = PlayJson.Parse(room.StateJson);
        state.ClockRunning = null;
        room.StateJson = PlayJson.Serialize(state);
        if (!rate)
        {
            match.Rated = false;
        }
    }

    private async Task ApplyAiTurnIfNeeded(GameRoom room, GameMatch match, CancellationToken cancellationToken)
    {
        if (match.OpponentType != OpponentType.Ai || match.Status != MatchStatus.Playing)
        {
            return;
        }

        var botSeat = room.Seats.FirstOrDefault(seat => SystemBotUser.IsBotId(seat.UserId));
        if (botSeat is null)
        {
            return;
        }

        var plan = PlanForMatch(match);
        switch (room.GameType)
        {
            case GameType.Chess:
                ApplyChessAiMove(room, match, botSeat, plan, cancellationToken);
                break;
            case GameType.Caro:
                ApplyCaroAiMove(room, match, botSeat, plan, cancellationToken);
                break;
            case GameType.CoTuong:
                ApplyCoTuongAiMove(room, match, botSeat, plan, cancellationToken);
                break;
            case GameType.CoGanh:
                ApplyCoGanhAiMove(room, match, botSeat, plan, cancellationToken);
                break;
            case GameType.OAnQuan:
                ApplyOAnQuanAiMove(room, match, botSeat, plan, cancellationToken);
                break;
            default:
                throw new InvalidOperationException($"Unsupported game type '{room.GameType}'.");
        }
    }

    private RankedAiPlan PlanForMatch(GameMatch match)
    {
        var planned = ai.Plan(match.GameType, match.Player1RatingBefore);
        if (string.IsNullOrWhiteSpace(match.AiDifficulty) || match.AiDifficulty == planned.DifficultyId)
        {
            return planned with
            {
                DifficultyLabel = match.AiDifficultyLabel ?? planned.DifficultyLabel,
                OpponentRating = match.Player2RatingBefore,
                RatingPolicy = match.AiRatingPolicy ?? planned.RatingPolicy,
            };
        }

        var band = _options.DifficultiesFor(match.GameType).FirstOrDefault(item => item.Id == match.AiDifficulty);
        return band is null
            ? planned
            : new RankedAiPlan(
                band.Id,
                match.AiDifficultyLabel ?? band.Label,
                match.Player2RatingBefore,
                match.AiRatingPolicy ?? planned.RatingPolicy,
                band.SearchDepth,
                band.Noise,
                band.BlunderChance,
                band.MaxNodes,
                band.MaxTimeMs,
                band.Quiesce);
    }

    private void ApplyChessAiMove(GameRoom room, GameMatch match, GameRoomSeat botSeat, RankedAiPlan plan, CancellationToken cancellationToken)
    {
        var state = PlayJson.Parse(room.StateJson);
        var position = new ChessPosition(state.ChessFen ?? ChessPosition.StartingFen);
        if (botSeat.Side.Length == 0 || botSeat.Side[0] != position.Turn || position.IsGameOver)
        {
            return;
        }

        ChessLegalMove chosen;
        try
        {
            chosen = ai.ChooseChessMove(position, plan, cancellationToken);
        }
        catch (OperationCanceledException)
        {
            var emergency = position.LegalMoves().FirstOrDefault();
            if (string.IsNullOrEmpty(emergency.From)) return;
            chosen = emergency;
        }

        if (!position.TryMove(chosen.From, chosen.To, chosen.Promotion, out var applied) || applied is null)
        {
            var fallback = position.LegalMoves().FirstOrDefault();
            if (string.IsNullOrEmpty(fallback.From) || !position.TryMove(fallback.From, fallback.To, fallback.Promotion, out applied) || applied is null)
            {
                return;
            }
        }

        state.ChessFen = applied.Position.Fen;
        state.ChessHistory = applied.Position.History;
        state.LastFrom = applied.From;
        state.LastTo = applied.To;
        ApplyClockIncrement(state, botSeat.Side);
        state.ClockRunning = applied.Position.Turn.ToString();
        state.ClockUpdatedAt = clock.UtcNow;
        room.StateJson = PlayJson.Serialize(state);
        room.Version += 1;
        room.LastActivityAt = clock.UtcNow;
        db.MatchMoves.Add(new MatchMove
        {
            Id = Guid.NewGuid(),
            MatchId = match.Id,
            Sequence = match.Moves.Count + 1,
            PlayerUserId = botSeat.UserId,
            Payload = $"{applied.From}{applied.To}{applied.Promotion}",
            ClockMsRemaining = botSeat.Side == "w" ? state.WhiteMs : state.BlackMs,
            PlayedAt = clock.UtcNow,
        });
        if (applied.Position.IsGameOver)
        {
            FinishFromChess(room, match, applied.Position);
        }
    }

    private void ApplyOAnQuanAiMove(GameRoom room, GameMatch match, GameRoomSeat botSeat, RankedAiPlan plan, CancellationToken cancellationToken)
    {
        if (!int.TryParse(botSeat.Side, out var playerId))
        {
            return;
        }

        var state = PlayJson.Parse(room.StateJson);
        var board = state.OAnQuan ?? OAnQuanRules.CreateInitialState();
        if (board.Status != "playing" || board.CurrentPlayer != playerId)
        {
            return;
        }

        var chosen = ai.ChooseOAnQuanMove(board, plan, cancellationToken);
        var direction = chosen.Direction is "cw" or "clockwise"
            ? OAnQuanDirection.Clockwise
            : OAnQuanDirection.CounterClockwise;
        var applied = OAnQuanRules.ApplyMoveForPlayer(board, chosen.Pit, direction, playerId);
        state.OAnQuan = applied.State;
        state.OAnQuanHistory.Add(applied.Description);
        state.LastPit = chosen.Pit;
        state.LastDirection = chosen.Direction;
        state.LastEvents = OAnQuanPublicMapper.ToPublicEvents(applied.Events);
        room.StateJson = PlayJson.Serialize(state);
        room.Version += 1;
        room.LastActivityAt = clock.UtcNow;
        db.MatchMoves.Add(new MatchMove
        {
            Id = Guid.NewGuid(),
            MatchId = match.Id,
            Sequence = match.Moves.Count + 1,
            PlayerUserId = botSeat.UserId,
            Payload = $"{chosen.Pit}:{chosen.Direction}",
            PlayedAt = clock.UtcNow,
        });
        if (applied.State.Status == "ended")
        {
            FinishFromOAnQuan(room, match, applied.State);
        }
    }

    private void ApplyCaroAiMove(GameRoom room, GameMatch match, GameRoomSeat botSeat, RankedAiPlan plan, CancellationToken cancellationToken)
    {
        var player = CaroRules.PlayerOf(botSeat.Side);
        var state = PlayJson.Parse(room.StateJson);
        var board = state.Caro ?? CaroRules.CreateInitial();
        CaroRules.Normalize(board);
        if (board.Status != "playing" || board.CurrentPlayer != player)
        {
            return;
        }

        var legal = CaroRules.LegalMoves(board);
        if (legal.Count == 0)
        {
            return;
        }

        int chosen;
        try
        {
            chosen = ai.ChooseCaroMove(board, plan, cancellationToken);
        }
        catch (OperationCanceledException)
        {
            chosen = legal[0];
        }

        CaroState applied;
        try
        {
            applied = CaroRules.Place(board, chosen, player);
        }
        catch (InvalidOperationException)
        {
            applied = CaroRules.Place(board, legal[0], player);
            chosen = legal[0];
        }

        state.Caro = applied;
        state.CaroHistory.Add(CaroRules.Describe(applied, player, chosen));
        room.StateJson = PlayJson.Serialize(state);
        room.Version += 1;
        room.LastActivityAt = clock.UtcNow;
        db.MatchMoves.Add(new MatchMove
        {
            Id = Guid.NewGuid(),
            MatchId = match.Id,
            Sequence = match.Moves.Count + 1,
            PlayerUserId = botSeat.UserId,
            Payload = chosen.ToString(),
            PlayedAt = clock.UtcNow,
        });
        if (applied.Status == "ended")
        {
            FinishFromCaro(room, match, applied);
        }
    }

    private void ApplyCoTuongAiMove(GameRoom room, GameMatch match, GameRoomSeat botSeat, RankedAiPlan plan, CancellationToken cancellationToken)
    {
        var state = PlayJson.Parse(room.StateJson);
        var position = RestoreCoTuong(state);
        if (botSeat.Side.Length == 0 || botSeat.Side[0] != position.Turn || position.IsGameOver)
        {
            return;
        }

        CoTuongLegalMove chosen;
        try
        {
            chosen = ai.ChooseCoTuongMove(position, plan, cancellationToken);
        }
        catch (OperationCanceledException)
        {
            var emergency = position.LegalMoves().FirstOrDefault();
            if (string.IsNullOrEmpty(emergency.From)) return;
            chosen = emergency;
        }

        if (!position.TryMove(chosen.From, chosen.To, out var applied) || applied is null)
        {
            var fallback = position.LegalMoves().FirstOrDefault();
            if (string.IsNullOrEmpty(fallback.From) || !position.TryMove(fallback.From, fallback.To, out applied) || applied is null)
            {
                return;
            }
        }

        PersistCoTuong(state, applied);
        room.StateJson = PlayJson.Serialize(state);
        room.Version += 1;
        room.LastActivityAt = clock.UtcNow;
        db.MatchMoves.Add(new MatchMove
        {
            Id = Guid.NewGuid(),
            MatchId = match.Id,
            Sequence = match.Moves.Count + 1,
            PlayerUserId = botSeat.UserId,
            Payload = $"{applied.From}{applied.To}",
            PlayedAt = clock.UtcNow,
        });
        if (applied.Position.IsGameOver)
        {
            FinishFromCoTuong(room, match, applied.Position);
        }
    }

    private void ApplyCoGanhAiMove(GameRoom room, GameMatch match, GameRoomSeat botSeat, RankedAiPlan plan, CancellationToken cancellationToken)
    {
        var state = PlayJson.Parse(room.StateJson);
        var board = state.CoGanh ?? CoGanhRules.CreateInitial();
        if (board.Status != "playing" || CoGanhRules.PlayerOf(botSeat.Side) != board.Turn)
        {
            return;
        }

        CoGanhMove chosen;
        try
        {
            chosen = ai.ChooseCoGanhMove(board, plan, cancellationToken);
        }
        catch (OperationCanceledException)
        {
            var emergency = CoGanhRules.LegalMoves(board).FirstOrDefault();
            if (emergency.From == 0 && emergency.To == 0 && !CoGanhRules.IsLegal(board, 0, 0)) return;
            chosen = emergency;
        }

        if (!CoGanhRules.TryMove(board, chosen.From, chosen.To, out var applied) || applied is null)
        {
            var fallback = CoGanhRules.LegalMoves(board).FirstOrDefault();
            if (!CoGanhRules.TryMove(board, fallback.From, fallback.To, out applied) || applied is null)
            {
                return;
            }
        }

        state.CoGanh = applied.State;
        room.StateJson = PlayJson.Serialize(state);
        room.Version += 1;
        room.LastActivityAt = clock.UtcNow;
        db.MatchMoves.Add(new MatchMove
        {
            Id = Guid.NewGuid(),
            MatchId = match.Id,
            Sequence = match.Moves.Count + 1,
            PlayerUserId = botSeat.UserId,
            Payload = $"{applied.From}-{applied.To}",
            PlayedAt = clock.UtcNow,
        });
        if (applied.State.Status == "ended")
        {
            FinishFromCoGanh(room, match, applied.State);
        }
    }

    private bool SyncClocks(GameRoom room, GameMatch match)
    {
        var state = PlayJson.Parse(room.StateJson);
        if (state.ClockRunning is null || state.ClockUpdatedAt is null || (state.WhiteMs ?? 0) <= 0)
        {
            return false;
        }

        var elapsed = (int)Math.Max(0, (clock.UtcNow - state.ClockUpdatedAt.Value).TotalMilliseconds);
        if (elapsed <= 0) return false;
        if (state.ClockRunning == "w") state.WhiteMs = Math.Max(0, (state.WhiteMs ?? 0) - elapsed);
        if (state.ClockRunning == "b") state.BlackMs = Math.Max(0, (state.BlackMs ?? 0) - elapsed);
        state.ClockUpdatedAt = clock.UtcNow;
        room.StateJson = PlayJson.Serialize(state);
        if (state.WhiteMs <= 0 || state.BlackMs <= 0)
        {
            var winner = state.WhiteMs <= 0 ? "b" : "w";
            CompleteInMemory(room, match, OutcomeForWinner(match, winner), ResultReason.Timeout, winner == "b" ? "Trắng hết giờ" : "Đen hết giờ", room.Rated);
        }

        return true;
    }

    private static void ApplyClockIncrement(PersistedPlayState state, string side)
    {
        // Increment is encoded in time control id like 3+2. Budget is stored as remaining ms.
        // Casual/ranked currently use the remaining budget only; increment is applied by the client-facing control id at start.
        _ = side;
        _ = state;
    }

    private async Task<RoomPublicDto> ToPublic(string code, string userId, CancellationToken cancellationToken)
    {
        var room = await LoadRoom(code, cancellationToken);
        var match = room.Matches.FirstOrDefault(item => item.Id == room.CurrentMatchId);
        var users = await db.Users.AsNoTracking()
            .Where(user => room.Seats.Select(seat => seat.UserId).Contains(user.Id))
            .ToDictionaryAsync(user => user.Id, cancellationToken);
        var state = PlayJson.Parse(room.StateJson);
        ChessPublicDto? chess = null;
        if (room.GameType == GameType.Chess)
        {
            var position = new ChessPosition(state.ChessFen ?? ChessPosition.StartingFen);
            chess = new ChessPublicDto(
                position.Fen,
                position.Turn.ToString(),
                state.ChessHistory,
                state.LastFrom is null ? null : new { from = state.LastFrom, to = state.LastTo },
                position.InCheck,
                position.IsGameOver || room.Status == MatchStatus.Finished,
                position.Status,
                state.WhiteMs is null ? null : new { w = state.WhiteMs, b = state.BlackMs, running = state.ClockRunning });
        }

        OAnQuanPublicDto? oaq = null;
        if (room.GameType == GameType.OAnQuan && state.OAnQuan is not null)
        {
            oaq = new OAnQuanPublicDto(
                OAnQuanPublicMapper.ToPublicState(state.OAnQuan),
                state.OAnQuanHistory,
                state.LastPit is null ? null : new { pit = state.LastPit, direction = state.LastDirection },
                state.LastEvents.Cast<object>().ToList());
        }

        CaroPublicDto? caro = null;
        if (room.GameType == GameType.Caro && state.Caro is not null)
        {
            CaroRules.Normalize(state.Caro);
            caro = new CaroPublicDto(
                state.Caro.Size,
                state.Caro.Cells,
                CaroRules.SideOf(state.Caro.CurrentPlayer),
                state.Caro.Status,
                state.Caro.Winner,
                state.Caro.LastIndex,
                state.Caro.WinningLine,
                state.CaroHistory);
        }

        CoTuongPublicDto? coTuong = null;
        if (room.GameType == GameType.CoTuong)
        {
            var position = RestoreCoTuong(state);
            coTuong = new CoTuongPublicDto(
                position.Fen,
                position.Turn.ToString(),
                state.CoTuongHistory,
                state.CoTuongLastFrom is null ? null : new { from = state.CoTuongLastFrom, to = state.CoTuongLastTo },
                position.InCheck,
                position.IsGameOver || room.Status == MatchStatus.Finished,
                position.Status);
        }

        CoGanhPublicDto? coGanh = null;
        if (room.GameType == GameType.CoGanh && state.CoGanh is not null)
        {
            var board = state.CoGanh;
            coGanh = new CoGanhPublicDto(
                board.Cells,
                board.Turn,
                board.Status,
                board.Winner,
                board.LastFrom,
                board.LastTo,
                board.Ganh,
                board.Vay,
                board.History);
        }

        var youSeat = room.Seats.FirstOrDefault(seat => seat.UserId == userId);
        var opponentType = match?.OpponentType == OpponentType.Ai ? "ai" : "human";
        var seatUserIds = room.Seats.Select(seat => seat.UserId).ToList();
        var ratings = await db.PlayerRatings.AsNoTracking()
            .Where(item => seatUserIds.Contains(item.UserId) && item.GameType == room.GameType)
            .ToDictionaryAsync(item => item.UserId, cancellationToken);
        RoomResultDto? result = null;
        if (match is { Status: MatchStatus.Finished })
        {
            var change = match.Rated ? ChangeFor(match, userId) : null;
            result = new RoomResultDto(
                match.StateSnapshot ?? "Ván đã kết thúc",
                WinnerSide(match),
                match.Rated,
                change,
                opponentType,
                match.AiDifficulty,
                match.AiDifficultyLabel);
        }

        return new RoomPublicDto(
            room.Code,
            room.GameType.ToId(),
            room.Mode == MatchMode.Ranked ? "ranked" : "casual",
            room.Rated,
            MapStatus(room.Status),
            room.Version,
            room.TimeControlId,
            youSeat is null ? null : new { playerId = youSeat.UserId, side = ParseSide(room.GameType, youSeat.Side) },
            room.Seats.Select(seat =>
            {
                var isAi = SystemBotUser.IsBotId(seat.UserId) || users.GetValueOrDefault(seat.UserId)?.IsBot == true;
                var persona = AiOpponentPersona.Resolve(match?.AiDifficulty);
                var name = isAi
                    ? persona.Name
                    : users.GetValueOrDefault(seat.UserId)?.DisplayName ?? "Kỳ thủ";
                var avatarId = isAi
                    ? persona.AvatarId
                    : users.GetValueOrDefault(seat.UserId)?.AvatarId ?? "seal-1";
                int? rating = null;
                if (match is not null)
                {
                    if (seat.UserId == match.Player1UserId) rating = match.Player1RatingBefore;
                    else if (seat.UserId == match.Player2UserId) rating = match.Player2RatingBefore;
                }

                rating ??= ratings.GetValueOrDefault(seat.UserId)?.Rating;
                return new PublicSeatDto(
                    seat.UserId,
                    name,
                    avatarId,
                    isAi || seat.Connected,
                    ParseSide(room.GameType, seat.Side),
                    isAi,
                    rating,
                    isAi || seat.Ready,
                    isAi ? null : SeatReconnectDeadline(seat));
            }).ToList(),
            room.Seats.Count < 2,
            chess,
            oaq,
            caro,
            coTuong,
            coGanh,
            result,
            room.DisconnectDeadline,
            room.CreatedAt,
            match?.Id,
            opponentType,
            match?.AiDifficulty,
            match?.AiDifficultyLabel,
            match?.AiRatingPolicy,
            match?.OpponentType == OpponentType.Ai
                ? (SystemBotUser.IsBotId(match.Player2UserId) ? match.Player2RatingBefore : match.Player1RatingBefore)
                : null);
    }

    private static RatingChangeDto? ChangeFor(GameMatch match, string userId)
    {
        var isP1 = match.Player1UserId == userId;
        if (!isP1 && match.Player2UserId != userId) return null;
        var oldRating = isP1 ? match.Player1RatingBefore : match.Player2RatingBefore;
        var newRating = isP1 ? match.Player1RatingAfter : match.Player2RatingAfter;
        if (newRating is null) return null;
        var result = match.Outcome switch
        {
            MatchOutcome.Draw => "draw",
            MatchOutcome.Player1Win => isP1 ? "win" : "loss",
            MatchOutcome.Player2Win => isP1 ? "loss" : "win",
            _ => "draw",
        };
        var oldRank = RankCatalog.GetByRating(oldRating);
        var newRank = RankCatalog.GetByRating(newRating.Value);
        return new RatingChangeDto(
            match.GameType.ToId(),
            result,
            oldRating,
            newRating.Value,
            newRating.Value - oldRating,
            oldRank.Id,
            newRank.Id,
            newRank.Level > oldRank.Level,
            newRank.Level < oldRank.Level,
            newRank.Level == RankCatalog.Max.Level && newRank.Id != oldRank.Id,
            match.OpponentType == OpponentType.Ai
                ? AiOpponentPersona.Resolve(match.AiDifficulty).Name
                : "Đối thủ",
            isP1 ? match.Player2RatingBefore : match.Player1RatingBefore,
            match.OpponentType == OpponentType.Ai ? "ai" : "human",
            match.AiDifficulty,
            match.AiDifficultyLabel);
    }

    private async Task<GameRoom> LoadRoom(string code, CancellationToken cancellationToken)
    {
        var normalized = code.Trim().ToUpperInvariant();
        return await db.GameRooms
            .Include(room => room.Seats)
            .Include(room => room.Matches).ThenInclude(match => match.Moves)
            .FirstOrDefaultAsync(room => room.Code == normalized, cancellationToken)
            ?? throw new CheslaxException("ROOM_NOT_FOUND", "Phòng không tồn tại.", 404);
    }

    private async Task<GameMatch> RequirePlaying(GameRoom room, CancellationToken cancellationToken)
    {
        _ = cancellationToken;
        var match = room.Matches.FirstOrDefault(item => item.Id == room.CurrentMatchId);
        if (match is null || room.Status != MatchStatus.Playing || match.Status != MatchStatus.Playing)
        {
            throw new CheslaxException("ROOM_ENDED", "Ván chưa bắt đầu hoặc đã kết thúc.", 409);
        }

        return match;
    }

    private static GameRoomSeat RequireSeat(GameRoom room, string userId) =>
        room.Seats.FirstOrDefault(seat => seat.UserId == userId)
        ?? throw new CheslaxException("UNAUTHORIZED", "Bạn không thuộc phòng này.", 403);

    private async Task EnsureNotBusy(string userId, CancellationToken cancellationToken)
    {
        await ReleaseIdleBusyAsync(userId, cancellationToken);
        if (await db.ActiveMatchLocks.AnyAsync(item => item.UserId == userId, cancellationToken)
            || await db.GameRoomSeats.AnyAsync(
                seat => seat.UserId == userId && seat.Room != null && seat.Room.Status == MatchStatus.Playing,
                cancellationToken))
        {
            throw new CheslaxException("ALREADY_IN_MATCH", "Bạn đang ở trong một ván hoặc hàng chờ.", 409);
        }
    }

    private async Task<User> RequireUser(string userId, CancellationToken cancellationToken)
    {
        _ = cancellationToken;
        return await db.Users.FirstOrDefaultAsync(user => user.Id == userId, cancellationToken)
            ?? throw new CheslaxException("NOT_FOUND", "Không tìm thấy tài khoản.", 404);
    }

    private async Task<int> RatingOf(string userId, GameType game, CancellationToken cancellationToken)
    {
        var rating = await db.PlayerRatings.AsNoTracking()
            .FirstOrDefaultAsync(item => item.UserId == userId && item.GameType == game, cancellationToken);
        return rating?.Rating ?? RankCatalog.StartingRating;
    }

    private async Task<string> UniqueCode(CancellationToken cancellationToken)
    {
        for (var attempt = 0; attempt < 24; attempt++)
        {
            var code = new string(RandomNumberGenerator.GetItems(RoomAlphabet, 6));
            if (!await db.GameRooms.AnyAsync(room => room.Code == code, cancellationToken))
            {
                return code;
            }
        }

        throw new CheslaxException("BUSY", "Không tạo được mã phòng duy nhất.", 503);
    }

    private static TimeControl RankedTimeControl(GameType game) =>
        game == GameType.Chess ? TimeControl.RankedChess : TimeControl.Off;

    private static PersistedPlayState CreateInitialState(GameType game, TimeControl time, DateTimeOffset now)
    {
        var state = new PersistedPlayState();
        if (game == GameType.Chess)
        {
            state.ChessFen = ChessPosition.StartingFen;
            if (time.IsTimed)
            {
                state.WhiteMs = time.BaseMilliseconds;
                state.BlackMs = time.BaseMilliseconds;
                state.ClockUpdatedAt = now;
            }
        }
        else if (game == GameType.Caro)
        {
            state.Caro = CaroRules.CreateInitial();
        }
        else if (game == GameType.CoTuong)
        {
            state.CoTuongFen = CoTuongPosition.StartingFen;
        }
        else if (game == GameType.CoGanh)
        {
            state.CoGanh = CoGanhRules.CreateInitial();
        }
        else if (game == GameType.OAnQuan)
        {
            state.OAnQuan = OAnQuanRules.CreateInitialState();
        }
        else
        {
            throw new InvalidOperationException($"Unsupported game type '{game}'.");
        }

        return state;
    }

    private static GameRoomSeat MakeSeat(Guid roomId, string userId, int number, string side, DateTimeOffset now) => new()
    {
        Id = Guid.NewGuid(),
        RoomId = roomId,
        UserId = userId,
        SeatNumber = number,
        Side = side,
        Connected = true,
        Ready = false,
        JoinedAt = now,
    };

    private async Task TryStartIfReady(GameRoom room, CancellationToken cancellationToken)
    {
        if (room.Status is not (MatchStatus.Waiting or MatchStatus.Finished))
        {
            return;
        }

        if (room.Seats.Count < 2)
        {
            return;
        }

        if (!room.Seats.All(seat => seat.Ready || SystemBotUser.IsBotId(seat.UserId)))
        {
            return;
        }

        if (room.Status == MatchStatus.Finished)
        {
            var now = clock.UtcNow;
            room.StateJson = PlayJson.Serialize(CreateInitialState(room.GameType, TimeControl.Parse(room.TimeControlId), now));
            room.Version += 1;
            room.DisconnectDeadline = null;
        }

        var match = await StartMatch(room, cancellationToken);
        await ApplyAiTurnIfNeeded(room, match, cancellationToken);
        await CommitMatchAsync(room, match, cancellationToken);
    }

    private static string PickHostSide(GameType game, string? pref)
    {
        if (game == GameType.OAnQuan) return "0";
        if (game == GameType.Caro)
        {
            if (pref is "x" or "o") return pref;
            return RandomNumberGenerator.GetInt32(0, 2) == 0 ? "x" : "o";
        }

        if (game == GameType.CoTuong)
        {
            if (pref is "r" or "b") return pref;
            return RandomNumberGenerator.GetInt32(0, 2) == 0 ? "r" : "b";
        }

        if (game == GameType.CoGanh)
        {
            if (pref is "red" or "blue") return pref;
            return RandomNumberGenerator.GetInt32(0, 2) == 0 ? "red" : "blue";
        }

        if (pref is "w" or "b") return pref;
        return RandomNumberGenerator.GetInt32(0, 2) == 0 ? "w" : "b";
    }

    private static string OtherSide(GameType game, string side) => game switch
    {
        GameType.OAnQuan => side == "0" ? "1" : "0",
        GameType.Caro => side == "x" ? "o" : "x",
        GameType.CoTuong => side == "r" ? "b" : "r",
        GameType.CoGanh => side == "red" ? "blue" : "red",
        _ => side == "w" ? "b" : "w",
    };

    private static CoTuongPosition RestoreCoTuong(PersistedPlayState state) =>
        new(state.CoTuongFen ?? CoTuongPosition.StartingFen, state.CoTuongHistory, state.CoTuongKeys);

    private static void PersistCoTuong(PersistedPlayState state, CoTuongMoveResult applied)
    {
        state.CoTuongFen = applied.Position.Fen;
        state.CoTuongHistory = applied.Position.History;
        state.CoTuongKeys = applied.Position.PositionKeys;
        state.CoTuongLastFrom = applied.From;
        state.CoTuongLastTo = applied.To;
    }

    private static MatchOutcome OutcomeForWinner(GameMatch match, string winnerSide) =>
        winnerSide == match.Player1Side ? MatchOutcome.Player1Win : MatchOutcome.Player2Win;

    private static string? WinnerSide(GameMatch match) => match.Outcome switch
    {
        MatchOutcome.Draw => "draw",
        MatchOutcome.Player1Win => match.Player1Side,
        MatchOutcome.Player2Win => match.Player2Side,
        _ => null,
    };

    private static object ParseSide(GameType game, string side)
    {
        if (game == GameType.OAnQuan && int.TryParse(side, out var n)) return n;
        return side;
    }

    private static string MapStatus(MatchStatus status) => status switch
    {
        MatchStatus.Waiting => "waiting",
        MatchStatus.Playing => "playing",
        MatchStatus.Finished => "ended",
        _ => "abandoned",
    };

    private static char? ParsePromotion(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) return null;
        return value[0];
    }

    private static IReadOnlyList<string> SeatIds(GameRoom room) => room.Seats.Select(seat => seat.UserId).ToList();

    private TimeSpan ReconnectGrace => TimeSpan.FromSeconds(Math.Max(1, _options.ReconnectGraceSeconds));

    private DateTimeOffset? SeatReconnectDeadline(GameRoomSeat seat)
    {
        if (seat.Connected || SystemBotUser.IsBotId(seat.UserId) || seat.LastDisconnectedAt is null)
        {
            return null;
        }

        return seat.LastDisconnectedAt.Value.Add(ReconnectGrace);
    }

    private void RefreshDisconnectDeadline(GameRoom room)
    {
        DateTimeOffset? earliest = null;
        if (room.Status == MatchStatus.Playing)
        {
            foreach (var seat in room.Seats)
            {
                var deadline = SeatReconnectDeadline(seat);
                if (deadline is not null && (earliest is null || deadline < earliest))
                {
                    earliest = deadline;
                }
            }
        }

        if (room.DisconnectDeadline != earliest)
        {
            room.DisconnectDeadline = earliest;
        }
    }

    private async Task SaveChangesIgnoringConcurrencyAsync(CancellationToken cancellationToken)
    {
        try
        {
            await db.SaveChangesAsync(cancellationToken);
        }
        catch (DbUpdateConcurrencyException)
        {
            foreach (var entry in db.ChangeTracker.Entries())
            {
                await entry.ReloadAsync(cancellationToken);
            }
        }
    }

    private async Task ForfeitPlayingAsync(
        GameRoom room,
        GameRoomSeat seat,
        ResultReason reason,
        string label,
        CancellationToken cancellationToken)
    {
        var match = room.Matches.FirstOrDefault(item => item.Id == room.CurrentMatchId);
        if (match is null || match.Status != MatchStatus.Playing || room.Status != MatchStatus.Playing)
        {
            return;
        }

        var winner = OtherSide(room.GameType, seat.Side);
        await CompleteAsync(room, match, OutcomeForWinner(match, winner), reason, label, rate: room.Rated, cancellationToken);
    }

    private async Task<bool> TryFinishExpiredDisconnectsAsync(
        GameRoom room,
        GameMatch match,
        DateTimeOffset now,
        CancellationToken cancellationToken)
    {
        await db.Entry(room).ReloadAsync(cancellationToken);
        await db.Entry(match).ReloadAsync(cancellationToken);
        if (room.Status != MatchStatus.Playing || match.Status != MatchStatus.Playing)
        {
            return false;
        }

        foreach (var seat in room.Seats)
        {
            await db.Entry(seat).ReloadAsync(cancellationToken);
        }

        var expired = room.Seats
            .Where(seat => SeatReconnectDeadline(seat) is { } deadline && now >= deadline)
            .OrderBy(seat => seat.LastDisconnectedAt)
            .ThenBy(seat => seat.SeatNumber)
            .ToList();
        if (expired.Count == 0)
        {
            RefreshDisconnectDeadline(room);
            return false;
        }

        if (expired.Count >= 2 && expired[0].LastDisconnectedAt == expired[1].LastDisconnectedAt)
        {
            CompleteInMemory(room, match, MatchOutcome.Draw, ResultReason.Abandonment, "Cả hai người đã mất kết nối", rate: false);
            return true;
        }

        var loser = expired[0];
        CompleteInMemory(
            room,
            match,
            OutcomeForWinner(match, OtherSide(room.GameType, loser.Side)),
            ResultReason.Abandonment,
            "Đối thủ mất kết nối quá lâu",
            room.Rated);
        return true;
    }
}
