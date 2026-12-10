namespace HelpDesk.Api.Common;

internal static class RowVersionParser
{
    private const int RowVersionByteLength = 8;
    private const int EncodedLength = 12;

    public static bool IsValid(string? rowVersion)
    {
        if (rowVersion is not { Length: EncodedLength })
        {
            return false;
        }

        Span<byte> buffer = stackalloc byte[RowVersionByteLength];

        return Convert.TryFromBase64String(
                   rowVersion,
                   buffer,
                   out int bytesWritten)
            && bytesWritten == RowVersionByteLength
            && Convert.ToBase64String(buffer) == rowVersion;
    }
}