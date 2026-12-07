using System.Text.Json;
using HelpDesk.Api.Data.Entities;
using HelpDesk.Api.DTOs;
using Xunit;

namespace HelpDesk.Tests.DTOs;

public sealed class TicketContractTests
{
    private static readonly JsonSerializerOptions JsonOptions =
        new(JsonSerializerDefaults.Web);

    [Fact]
    public void Handover_request_deserializes_expected_fields()
    {
        const string json = """
            {
                "toUserId": "agent-ravi-id",
                "reason": "End of shift",
                "rowVersion": "AAAAAAAAB9E="
            }
            """;

        var request =
            JsonSerializer.Deserialize<HandoverTicketRequestDto>(
                json,
                JsonOptions);

        Assert.NotNull(request);
        Assert.Equal("agent-ravi-id", request.ToUserId);
        Assert.Equal("End of shift", request.Reason);
        Assert.Equal("AAAAAAAAB9E=", request.RowVersion);
    }

    [Fact]
    public void Handover_request_preserves_missing_fields_for_validation()
    {
        var request =
            JsonSerializer.Deserialize<HandoverTicketRequestDto>(
                "{}",
                JsonOptions);

        Assert.NotNull(request);
        Assert.Null(request.ToUserId);
        Assert.Null(request.Reason);
        Assert.Null(request.RowVersion);
    }

    [Theory]
    [InlineData("""{"ticketId": 42}""")]
    [InlineData("""{"performedByUserId": "admin-id"}""")]
    [InlineData("""{"handoverCount": 100}""")]
    public void Handover_request_rejects_unmapped_fields(string json)
    {
        Assert.Throws<JsonException>(() =>
            JsonSerializer.Deserialize<HandoverTicketRequestDto>(
                json,
                JsonOptions));
    }

    [Fact]
    public void Audit_event_serializes_event_type_as_string()
    {
        var auditEvent = new TicketAuditEventDto(
            Id: 1,
            TicketId: 42,
            EventType: TicketAuditEventType.StatusChanged,
            ActorName: "Test Agent",
            ActorRole: "Agent",
            FieldName: "Status",
            OldValue: "New",
            NewValue: "InProgress",
            Note: null,
            IsPublic: true,
            OccurredAt: new DateTimeOffset(
                2026, 12, 7, 10, 0, 0, TimeSpan.Zero));

        var json = JsonSerializer.Serialize(
            auditEvent,
            JsonOptions);

        using var document = JsonDocument.Parse(json);

        var eventType = document.RootElement
            .GetProperty("eventType");

        Assert.Equal(JsonValueKind.String, eventType.ValueKind);
        Assert.Equal("StatusChanged", eventType.GetString());
    }
}