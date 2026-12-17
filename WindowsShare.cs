using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

static class WindowsShare
{
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct Resource
    {
        public int scope, type, displayType, usage;
        public string localName, remoteName, comment, provider;
    }

    [DllImport("mpr.dll", CharSet = CharSet.Unicode)]
    static extern int WNetAddConnection2(ref Resource resource, string password, string username, int flags);

    [DllImport("mpr.dll", CharSet = CharSet.Unicode)]
    static extern int WNetGetUser(string resource, StringBuilder user, ref int length);

    static object Verify(string server)
    {
        if (!Regex.IsMatch(server, @"\A[a-zA-Z0-9][a-zA-Z0-9._-]{0,252}\z"))
            return new { ok = false, windowsCode = 87 };
        string share = @"\\" + server + @"\enabler";
        var resource = new Resource { type = 1, remoteName = share };
        int code = WNetAddConnection2(ref resource, null, null, 0);
        if (code != 0) return new { ok = false, windowsCode = code };
        int length = 256;
        var user = new StringBuilder(length);
        code = WNetGetUser(share, user, ref length);
        if (code == 234 && length > 0 && length <= 4096)
        {
            user = new StringBuilder(length);
            code = WNetGetUser(share, user, ref length);
        }
        if (code != 0) return new { ok = false, windowsCode = code };
        using (var file = File.Open(share + @"\omsbroker", FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
        {
            if (file.ReadByte() < 0) return new { ok = false, windowsCode = 38 };
        }
        return new { ok = true, identity = user.ToString(), shareReadable = true };
    }

    static void Main()
    {
        Console.OutputEncoding = new UTF8Encoding(false);
        object result;
        try { result = Verify(Console.In.ReadToEnd()); }
        catch (IOException error) { result = new { ok = false, windowsCode = error.HResult & 65535 }; }
        catch (UnauthorizedAccessException) { result = new { ok = false, windowsCode = 5 }; }
        Console.Write(new JavaScriptSerializer().Serialize(result));
    }
}
