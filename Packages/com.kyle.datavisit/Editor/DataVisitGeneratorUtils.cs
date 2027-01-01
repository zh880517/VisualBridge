using System;
using System.Collections.Generic;
using System.IO;
using System.Reflection;
using System.Text;

namespace CodeGen
{
    /// <summary>DataVisit 代码生成所需的最小 C# 文本和类型名称工具。</summary>
    public static class GeneratorUtils
    {
        private static readonly Dictionary<Type, string> BuiltInTypes = new()
        {
            [typeof(long)] = "long",
            [typeof(ulong)] = "ulong",
            [typeof(int)] = "int",
            [typeof(uint)] = "uint",
            [typeof(short)] = "short",
            [typeof(ushort)] = "ushort",
            [typeof(byte)] = "byte",
            [typeof(sbyte)] = "sbyte",
            [typeof(bool)] = "bool",
            [typeof(float)] = "float",
            [typeof(double)] = "double",
            [typeof(string)] = "string",
        };

        public static string TypeToName(Type type, string nameSpace = null)
        {
            if (BuiltInTypes.TryGetValue(type, out var builtIn))
                return FixedByNameSpace(builtIn, nameSpace);

            if (type.IsGenericType)
            {
                var arguments = type.GetGenericArguments();
                var fullName = type.GetGenericTypeDefinition().FullName ?? type.Name;
                var tick = fullName.IndexOf('`');
                var typeName = tick < 0 ? fullName : fullName[..tick];
                var builder = new StringBuilder(FixedByNameSpace(typeName, nameSpace));
                builder.Append('<');
                for (var index = 0; index < arguments.Length; index++)
                {
                    if (index > 0)
                        builder.Append(',');
                    builder.Append(TypeToName(arguments[index], nameSpace));
                }
                builder.Append('>');
                return builder.ToString();
            }

            return FixedByNameSpace(type.FullName ?? type.Name, nameSpace);
        }

        private static string FixedByNameSpace(string typeName, string nameSpace)
        {
            if (!string.IsNullOrEmpty(nameSpace) && typeName.Length > nameSpace.Length
                && typeName.StartsWith(nameSpace, StringComparison.Ordinal)
                && typeName[nameSpace.Length] == '.')
                return typeName[(nameSpace.Length + 1)..];
            return typeName;
        }

        /// <summary>内容未变化时保留原文件，减少 Unity 的无效重编译。</summary>
        public static bool WriteToFile(string filePath, string context)
        {
            if (File.Exists(filePath))
            {
                var existing = File.ReadAllText(filePath, Encoding.UTF8);
                if (string.Equals(existing, context, StringComparison.Ordinal))
                    return false;
            }
            else
            {
                var directory = Path.GetDirectoryName(filePath);
                if (!string.IsNullOrEmpty(directory))
                    Directory.CreateDirectory(directory);
            }

            File.WriteAllText(filePath, context, Encoding.UTF8);
            return true;
        }
    }
}
